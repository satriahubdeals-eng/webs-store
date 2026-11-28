import { prisma } from '../../config/database.js';
import { getSetting } from '../../utils/settings.js';
import { createNotification } from '../engagement/notification.service.js';

export async function tryAiSellerReply({ room, userMessage, io }) {
  if (!room?.store?.aiAssistantEnabled) return null;

  const groqCfg = await getSetting('groq_config', {});
  const apiKey = groqCfg?.apiKey || process.env.GROQ_API_KEY;
  const model = groqCfg?.model || process.env.AI_MODEL || 'llama-3.3-70b-versatile';
  if (!apiKey) return null;

  const products = await prisma.product.findMany({
    where: { storeId: room.storeId, status: 'ACTIVE' },
    include: { variants: { where: { isActive: true } } },
    take: 25
  });

  const catalogText = products.map((p) => {
    const vars = p.variants.map((v) => `${v.name}: Rp ${Number(v.priceUser).toLocaleString('id-ID')}`).join(', ');
    return `- ${p.name} (${p.orderType}): ${p.description} | Varian: ${vars || 'Rp ' + Number(p.priceUser).toLocaleString('id-ID')}`;
  }).join('\n');

  const systemPrompt = `Kamu adalah AI Asisten Penjual untuk toko "${room.store.name}" di marketplace LAPAKIN.
ATURAN KETAT:
1. Jawab pertanyaan pelanggan HANYA berdasarkan informasi toko dan katalog produk di bawah ini.
2. Gunakan bahasa Indonesia yang ramah, ringkas, dan jelas.
3. JIKA jawaban tidak ada di informasi di bawah (misalnya negosiasi harga, komplain pesanan spesifik, stok khusus, atau pertanyaan di luar deskripsi), JANGAN mengarang. Balas persis dengan menjelaskan bahwa pertanyaan ini perlu konfirmasi penjual dan tambahkan tag [ESCALATE] di akhir kalimat.

INFO TOKO:
Nama: ${room.store.name}
Deskripsi: ${room.store.description || '-'}
Catatan Tambahan: ${room.store.aiKnowledgeExtra || '-'}

KATALOG PRODUK TOKO:
${catalogText || 'Belum ada produk.'}`;

  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 280,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userMessage }
        ]
      }),
      signal: AbortSignal.timeout(10000)
    });
    const data = await res.json();
    let reply = data?.choices?.[0]?.message?.content?.trim();
    if (!reply) return null;

    const needsSeller = reply.includes('[ESCALATE]');
    reply = reply.replace(/\[ESCALATE\]/g, '').trim();

    const aiMsg = await prisma.chatMessage.create({
      data: { roomId: room.id, senderId: null, senderType: 'AI', content: reply }
    });

    if (needsSeller) {
      await prisma.chatRoom.update({ where: { id: room.id }, data: { needsSeller: true, lastMessageAt: new Date() } });
      await createNotification({
        userId: room.store.ownerId,
        type: 'CHAT',
        title: 'Pelanggan Butuh Konfirmasi Penjual',
        message: `AI Asisten meneruskan pesan pelanggan di chat toko ${room.store.name}.`,
        linkUrl: `/chat?room=${room.id}`
      });
    } else {
      await prisma.chatRoom.update({ where: { id: room.id }, data: { lastMessageAt: new Date() } });
    }

    io.to(`room:${room.id}`).emit('chat:message', aiMsg);
    return aiMsg;
  } catch {
    return null;
  }
}
