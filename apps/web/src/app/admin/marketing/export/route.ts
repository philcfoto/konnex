import { NextResponse, type NextRequest } from "next/server";
import { adminApi, adminGate, isGate, SEGMENT_RE } from "@/lib/admin";

// Downloads one RFM segment as CSV: only customers whose current email
// consent is granted, so the file is safe to import into an email tool.
// The admin API audits every export (segment.export).

const cell = (v: string) => {
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; // no spreadsheet formulas
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function POST(req: NextRequest) {
  // A plain form post, so check it came from this site (server actions do this themselves).
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== req.headers.get("host")) return new NextResponse("Forbidden", { status: 403 });
  const segment = String((await req.formData()).get("segment") ?? "");
  if (!SEGMENT_RE.test(segment)) return new NextResponse("Unknown segment", { status: 400 });
  const gate = await adminGate();
  if (gate.state !== "ok") return NextResponse.redirect(new URL("/admin/marketing", req.url), 303);
  const r = await adminApi<{ rows: { ref: string; firstName: string; email: string }[] }>(gate, `/admin/segments/${segment}/export`, {});
  if (isGate(r)) return NextResponse.redirect(new URL("/admin/marketing", req.url), 303);
  const csv = ["customer_id,first_name,email", ...r.rows.map((x) => [x.ref, x.firstName, x.email].map(cell).join(","))].join("\r\n") + "\r\n";
  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="konnex-${segment}-${date}.csv"`,
      "cache-control": "no-store",
    },
  });
}
