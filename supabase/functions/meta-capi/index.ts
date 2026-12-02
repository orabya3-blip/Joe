// Meta Conversions API: sends a server-side "Purchase" event for every new order.
// Triggered by a Supabase Database Webhook on INSERT into public.orders.
// Required secrets: META_PIXEL_ID, META_ACCESS_TOKEN (optional: META_TEST_EVENT_CODE)

const PIXEL_ID = Deno.env.get("META_PIXEL_ID") ?? "";
const TOKEN = Deno.env.get("META_ACCESS_TOKEN") ?? "";
const TEST_CODE = Deno.env.get("META_TEST_EVENT_CODE") ?? "";
const SB_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

async function sha256(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function clean(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function egyptPhone(value: unknown): string {
  let d = String(value ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0")) d = "20" + d.slice(1);
  else if (d.length === 10 && d.startsWith("1")) d = "20" + d;
  return d;
}

async function hashed(value: string): Promise<string[] | undefined> {
  return value ? [await sha256(value)] : undefined;
}

Deno.serve(async (req) => {
  try {
    const body = await req.json().catch(() => ({}));
    const id = body?.record?.id;
    if (body?.type !== "INSERT" || body?.table !== "orders" || !id) {
      return new Response("ignored", { status: 200 });
    }
    if (!PIXEL_ID || !TOKEN) {
      return new Response("missing META_PIXEL_ID or META_ACCESS_TOKEN", { status: 500 });
    }

    // Re-read the order from the database, so only real orders are ever reported.
    const res = await fetch(`${SB_URL}/rest/v1/orders?id=eq.${encodeURIComponent(id)}&select=*`, {
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` },
    });
    const rows = await res.json();
    const order = Array.isArray(rows) ? rows[0] : null;
    if (!order) return new Response("order not found", { status: 404 });

    const created = order.created_at ? Date.parse(order.created_at) : Date.now();
    if (Date.now() - created > 60 * 60 * 1000) {
      return new Response("order too old, skipped", { status: 200 });
    }

    const addr = order.shipping_address ?? {};
    const names = clean(addr.fullName).split(/\s+/).filter(Boolean);

    const userData: Record<string, unknown> = {
      ph: await hashed(egyptPhone(order.contact_phone)),
      em: await hashed(clean(addr.email)),
      fn: await hashed(names[0] ?? ""),
      ln: await hashed(names.slice(1).join(" ")),
      country: await hashed("eg"),
      external_id: await hashed(egyptPhone(order.contact_phone)),
    };
    for (const k of Object.keys(userData)) if (!userData[k]) delete userData[k];

    const payload: Record<string, unknown> = {
      data: [{
        event_name: "Purchase",
        event_time: Math.floor(created / 1000),
        // Same ID the website pixel uses (order_number), so Meta counts the order once.
        event_id: order.order_number ?? String(id),
        action_source: "website",
        event_source_url: "https://www.joe-wear.com/checkout",
        user_data: userData,
        custom_data: {
          value: Number(order.total_amount) || 0,
          currency: "EGP",
          order_id: order.order_number ?? String(id),
        },
      }],
    };
    if (TEST_CODE) payload.test_event_code = TEST_CODE;

    const fb = await fetch(
      `https://graph.facebook.com/v24.0/${PIXEL_ID}/events?access_token=${encodeURIComponent(TOKEN)}`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) },
    );
    const result = await fb.text();
    console.log("Meta CAPI", fb.status, result);
    return new Response(result, { status: fb.ok ? 200 : 502, headers: { "Content-Type": "application/json" } });
  } catch (err) {
    console.error("meta-capi error", err);
    return new Response(String(err), { status: 500 });
  }
});
