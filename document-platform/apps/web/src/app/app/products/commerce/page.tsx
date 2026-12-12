'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { fetchApi } from '../../../../lib/api';

type Store = { id: string; external_account_id: string; last_sync_at: string | null };
type Product = { id: string; title: string; connection_id: string };
type Order = { id: string; external_order_id: string; status: string; totals_json: { currency: string; totalMinor: number } };
type Inventory = { id: string; product_id: string; location: string; quantity: number };
type Job = { id: string; type: string; status: string; error_code: string | null };
type Change = { id: string; title: string; operation: string; amountMinor?: number; currency?: string; quantity?: number; location?: string };

const control = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900';

export default function CommerceWorkspace() {
  const [stores, setStores] = useState<Store[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [inventory, setInventory] = useState<Inventory[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [change, setChange] = useState<Change>();
  const [operation, setOperation] = useState('price');
  const [notice, setNotice] = useState('');
  const [available, setAvailable] = useState(false);
  const [pending, setPending] = useState(false);

  const refresh = useCallback(async () => {
    const [storeRows, listings, orderRows, stock, updates] = await Promise.all([
      fetchApi<Store[]>('/commerce/list/connections'),
      fetchApi<Product[]>('/commerce/list/products'),
      fetchApi<Order[]>('/commerce/list/orders'),
      fetchApi<Inventory[]>('/commerce/list/inventory'),
      fetchApi<Job[]>('/commerce/list/jobs'),
    ]);
    setAvailable(storeRows.success);
    if (!storeRows.success) {
      setNotice(storeRows.error?.message || 'Commerce Seller Tools are unavailable for this workspace.');
      return;
    }
    setStores(storeRows.data ?? []);
    setProducts(listings.data ?? []);
    setOrders(orderRows.data ?? []);
    setInventory(stock.data ?? []);
    setJobs(updates.data ?? []);
  }, []);

  useEffect(() => { void Promise.resolve().then(refresh); }, [refresh]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name')).trim();
    setPending(true);
    const result = await fetchApi('/commerce/connections/fixture', { method: 'POST', body: JSON.stringify({ externalId: 'fixture-' + name }) });
    setNotice(result.success ? 'Synthetic store connected.' : result.error?.message || 'The store could not be connected.');
    if (result.success) await refresh();
    setPending(false);
  }

  async function sync(store: Store, resource: string) {
    setPending(true);
    const result = await fetchApi(`/commerce/connections/${store.id}/sync`, { method: 'POST',
      body: JSON.stringify({ resource, requestId: crypto.randomUUID() }) });
    setNotice(result.success ? 'Sync queued.' : result.error?.message || 'Sync could not be queued.');
    if (result.success) await refresh();
    setPending(false);
  }

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const product = products.find(({ id }) => id === form.get('product'));
    if (!product) return;
    setPending(true);
    const result = await fetchApi<Change>(`/commerce/connections/${product.connection_id}/actions`, { method: 'POST',
      body: JSON.stringify({ productId: product.id, operation,
        ...(operation === 'price' ? { amountMinor: Number(form.get('amount')), currency: form.get('currency') }
          : { quantity: Number(form.get('quantity')), location: form.get('location') }),
      }),
    });
    if (result.success) setChange(result.data);
    else setNotice(result.error?.message || 'The action could not be prepared.');
    setPending(false);
  }

  async function confirm() {
    if (!change || pending) return;
    setPending(true);
    const result = await fetchApi(`/commerce/actions/${change.id}/confirm`, { method: 'POST', body: JSON.stringify({ confirmed: true }) });
    if (result.success) setChange(undefined);
    setNotice(result.success ? 'Confirmed action queued.' : result.error?.message || 'The action could not be confirmed.');
    setPending(false);
  }

  return (
    <section className="mx-auto max-w-4xl space-y-6 p-6 text-slate-900 dark:text-slate-100">
      <h1 className="text-3xl font-bold">Commerce Seller Tools</h1>
      {notice && <p role="status">{notice}</p>}
      {available && <>
        <form onSubmit={create} className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1">Synthetic store name
            <input name="name" required pattern="[a-z0-9-]{1,40}" placeholder="demo-store" className={control} />
          </label>
          <button className={control} disabled={pending}>Connect synthetic store</button>
        </form>
        <section className="space-y-3">
          <div className="flex items-center justify-between"><h2 className="text-xl font-semibold">Connected stores</h2>
            <button className={control} onClick={() => void refresh()}>Refresh</button>
          </div>
          {stores.map((store) => <div key={store.id} className="space-y-2 rounded-lg border border-slate-300 p-4 dark:border-slate-700">
            <p>{store.external_account_id}</p>
            <div className="flex flex-wrap gap-2">{['products', 'inventory', 'orders'].map((resource) =>
              <button key={resource} disabled={pending} className={control} onClick={() => void sync(store, resource)}>Sync {resource}</button>)}</div>
          </div>)}
        </section>
        {!!jobs.length && <section><h2 className="font-semibold">Sync jobs</h2><ul className="text-sm">
          {jobs.map((job) => <li key={job.id}>{job.type} · {job.status}{job.error_code ? ` · ${job.error_code}` : ''}</li>)}
        </ul></section>}
        {!!inventory.length && <section><h2 className="font-semibold">Inventory</h2><ul className="text-sm">
          {inventory.map((row) => <li key={row.id}>{products.find(({ id }) => id === row.product_id)?.title ?? row.product_id} · {row.location} · {row.quantity} in stock</li>)}
        </ul></section>}
        {!!orders.length && <section><h2 className="font-semibold">Orders</h2><ul className="text-sm">
          {orders.map((order) => <li key={order.id}>{order.external_order_id} · {order.status} · {new Intl.NumberFormat(undefined,
            { style: 'currency', currency: order.totals_json.currency }).format(order.totals_json.totalMinor / 100)}</li>)}
        </ul></section>}
        {!!products.length && !change && (
          <form onSubmit={preview} className="grid gap-3 rounded-lg border border-slate-300 p-4 dark:border-slate-700">
            <h2 className="font-semibold">Prepare listing change</h2>
            <label className="grid gap-1">Listing<select className={control} name="product" required>{products.map((product) =>
              <option key={product.id} value={product.id}>{product.title}</option>)}</select></label>
            <label className="grid gap-1">Change<select value={operation} onChange={(event) => setOperation(event.target.value)} className={control}>
              <option value="price">Price</option><option value="inventory">Inventory</option>
            </select></label>
            {operation === 'price' ? <>
              <label className="grid gap-1">Price in cents or paise<input name="amount" type="number" min="1" required className={control} /></label>
              <label className="grid gap-1">Currency<select name="currency" className={control}><option>USD</option><option>INR</option></select></label>
            </> : <>
              <label className="grid gap-1">Location ID<input name="location" defaultValue="fixture-location" required className={control} /></label>
              <label className="grid gap-1">Quantity<input name="quantity" type="number" min="0" required className={control} /></label>
            </>}
            <button className={control} disabled={pending}>Review change</button>
          </form>
        )}
        {change && <form className="grid gap-3 rounded-lg border border-amber-400 p-4" onSubmit={(event) => { event.preventDefault(); void confirm(); }}>
          <h2 className="font-semibold">Confirm {change.operation} change</h2>
          <p>{change.title} · {change.operation === 'price' ? `${change.amountMinor} minor units ${change.currency}` : `${change.quantity} units at ${change.location}`}</p>
          <label><input type="checkbox" required /> I authorize this change to the connected store.</label>
          <div className="flex gap-2"><button className={control} disabled={pending}>Confirm and queue</button>
            <button type="button" className={control} onClick={() => setChange(undefined)}>Go back</button>
          </div>
        </form>}
      </>}
    </section>
  );
}
