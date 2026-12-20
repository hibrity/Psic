/** Forma do produto exposta pelo backend (product.entity). */
export interface ProductJson {
  id: number;
  sku: string;
  name: string;
  categoryId: number | null;
  priceCents: number;
  stock: number;
  active: boolean;
}

export interface CategoryJson {
  id: number;
  name: string;
}
