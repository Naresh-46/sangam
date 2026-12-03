import { NextResponse } from "next/server";

const apiUrl = process.env.API_URL || "http://localhost:8000";

export async function GET() {
  try {
    const response = await fetch(`${apiUrl}/api/regulations`, {
      cache: "no-store",
    });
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
      { error: "Regulations API is temporarily unreachable." },
      { status: 503 },
    );
  }
}
