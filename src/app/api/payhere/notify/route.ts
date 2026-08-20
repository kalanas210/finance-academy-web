import { NextResponse } from "next/server";
import { PAYHERE_STATUS, verifyNotification } from "@/lib/payhere";

export const dynamic = "force-dynamic";

/**
 * POST /api/payhere/notify, PayHere's server-to-server callback.
 *
 * This is the only trustworthy confirmation that money moved; the browser
 * redirect can be forged. Once persistence exists, mark the order paid here.
 */
export async function POST(request: Request) {
  const form = await request.formData();
  const payload = {
    merchant_id: String(form.get("merchant_id") ?? ""),
    order_id: String(form.get("order_id") ?? ""),
    payhere_amount: String(form.get("payhere_amount") ?? ""),
    payhere_currency: String(form.get("payhere_currency") ?? ""),
    status_code: String(form.get("status_code") ?? ""),
    md5sig: String(form.get("md5sig") ?? ""),
    payment_id: String(form.get("payment_id") ?? ""),
  };

  if (!verifyNotification(payload)) {
    console.warn("[payhere] signature mismatch for order", payload.order_id);
    return new NextResponse("invalid signature", { status: 400 });
  }

  if (payload.status_code === PAYHERE_STATUS.SUCCESS) {
    // TODO: persist the paid order once a database is wired up.
    console.info("[payhere] payment success", payload.order_id, payload.payment_id);
  } else {
    console.info("[payhere] payment not completed", payload.order_id, payload.status_code);
  }

  return new NextResponse("ok", { status: 200 });
}
