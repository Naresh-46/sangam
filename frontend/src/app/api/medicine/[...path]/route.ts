import { NextRequest, NextResponse } from "next/server";

const apiUrl = process.env.API_URL || "http://localhost:8000";
type Context = { params: Promise<{ path: string[] }> };

export async function GET(request: NextRequest, context: Context) {
  const { path } = await context.params;
  const upstream = new URL(
    `${apiUrl}/api/medicine/${path.map(encodeURIComponent).join("/")}`,
  );
  upstream.search = request.nextUrl.search;
  try {
    const response = await fetch(upstream, { cache: "no-store" });
    const data = await response.arrayBuffer();
    return new NextResponse(data, {
      status: response.status,
      headers: {
        "content-type":
          response.headers.get("content-type") || "application/json",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Medicine verification API is temporarily unreachable." },
      { status: 503 },
    );
  }
}
