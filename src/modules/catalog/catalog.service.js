import { prisma } from '../../config/database.js';

export function resolveMemberPrice(item, memberLevel = 'USER') {
  if (memberLevel === 'VIP' && item.priceVip != null) return Number(item.priceVip);
  if (memberLevel === 'RESELLER' && item.priceReseller != null) return Number(item.priceReseller);
  return Number(item.priceUser);
}

export async function listCatalog({ q, categorySlug, orderType, sort, memberLevel = 'USER', userId = null }) {
  const where = { status: 'ACTIVE' };
  if (categorySlug && categorySlug !== 'all') where.category = { slug: categorySlug };
  if (orderType && ['INSTANT', 'PO_MANUAL'].includes(orderType)) where.orderType = orderType;
  if (q?.trim()) {
    where.OR = [
      { name: { contains: q.trim(), mode: 'insensitive' } },
      { description: { contains: q.trim(), mode: 'insensitive' } }
    ];
  }

  let orderBy = { totalSold: 'desc' };
  if (sort === 'cheapest') orderBy = { priceUser: 'asc' };
  if (sort === 'newest') orderBy = { createdAt: 'desc' };
  if (sort === 'rating') orderBy = { ratingAvg: 'desc' };

  const [categories, products, wishlists] = await Promise.all([
    prisma.category.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } }),
    prisma.product.findMany({
      where,
      orderBy,
      include: {
        category: { select: { name: true, slug: true, icon: true } },
        store: { select: { id: true, name: true, slug: true, isVerified: true, status: true, logoUrl: true } },
        variants: { where: { isActive: true }, orderBy: { priceUser: 'asc' } }
      },
      take: 60
    }),
    userId ? prisma.wishlist.findMany({ where: { userId }, select: { productId: true } }) : []
  ]);

  const wishSet = new Set(wishlists.map((w) => w.productId));
  const formatted = products
    .filter((p) => !p.store || p.store.status === 'ACTIVE')
    .map((p) => {
      const variants = p.variants.map((v) => ({ ...v, effectivePrice: resolveMemberPrice(v, memberLevel) }));
      const minPrice = variants.length ? Math.min(...variants.map((v) => v.effectivePrice)) : resolveMemberPrice(p, memberLevel);
      return {
        ...p,
        variants,
        effectivePrice: minPrice,
        isWishlisted: wishSet.has(p.id)
      };
    });

  return { categories, products: formatted };
}

export async function getProductBySlug(slug, memberLevel = 'USER', userId = null) {
  const product = await prisma.product.findUnique({
    where: { slug },
    include: {
      category: true,
      store: true,
      variants: { where: { isActive: true }, orderBy: { priceUser: 'asc' } },
      reviews: {
        include: { buyer: { select: { name: true, username: true } } },
        orderBy: { createdAt: 'desc' },
        take: 20
      }
    }
  });
  if (!product || product.status !== 'ACTIVE') return null;

  const variants = product.variants.map((v) => ({
    ...v,
    effectivePrice: resolveMemberPrice(v, memberLevel)
  }));
  const isWishlisted = userId
    ? Boolean(await prisma.wishlist.findUnique({ where: { userId_productId: { userId, productId: product.id } } }))
    : false;

  return {
    ...product,
    variants,
    effectivePrice: variants.length ? variants[0].effectivePrice : resolveMemberPrice(product, memberLevel),
    isWishlisted
  };
}
