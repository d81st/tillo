export interface SearchResult {
  customers: Array<{ id: number; name: string; phone: string; debt: number }>;
  stations: Array<{ id: number; name: string; zone: string; busy: boolean }>;
  sessions: Array<{ id: number; status: string; startedAt: Date; stationName: string; customerName: string | null; total: number | null }>;
  products: Array<{ id: number; name: string; price: number; stock: number | null }>;
}
