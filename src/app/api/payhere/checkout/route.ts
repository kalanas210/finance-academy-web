import { NextResponse } from "next/server";
import { checkoutHash, formatAmount, isSandbox, payhereConfigured } from "@/lib/payhere";

export const dynamic = "force-dynamic";

/**
 * POST /api/payhere/checkout
 * Returns everything payhere.js needs to open the sandbox checkout.
 * The merchant secret never leaves the server, only the derived hash does.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);

  if (!body?.orderId || typeof body.amount !== "number") {
    return NextResponse.json({ error: "orderId and amount are required" }, { status: 400 });
  }

  const currency = typeof body.currency === "string" ? body.currency : "LKR";

  if (!payhereConfigured()) {
    // Demo mode, the UI falls back to a simulated sandbox payment.
    return NextResponse.json({
      configured: false,
      sandbox: true,
      reason: "PAYHERE_MERCHANT_ID / PAYHERE_MERCHANT_SECRET are not set",
    });
  }

  return NextResponse.json({
    configured: true,
    sandbox: isSandbox(),
    merchantId: process.env.PAYHERE_MERCHANT_ID,
    orderId: body.orderId,
    amount: formatAmount(body.amount),
    currency,
    hash: checkoutHash({ orderId: body.orderId, amount: body.amount, currency }),
  });
}
