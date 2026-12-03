import { NextRequest, NextResponse } from "next/server";

const apiUrl = process.env.API_URL || "http://localhost:8000";
type Context = { params: Promise<{ path: string[] }> };

const educationalNotice =
  "Educational reference only. Not a substitute for licensed medical advice, clinical judgment, or regulatory decisions.";

async function getWikipediaSummary(name: string) {
  const response = await fetch(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(name)}`,
    {
      headers: { "User-Agent": "ANATA-Medicine-Verification/1.0" },
      cache: "force-cache",
      signal: AbortSignal.timeout(6_000),
    },
  );
  if (!response.ok) {
    return NextResponse.json(
      { error: "Wikipedia information is temporarily unavailable. Please try again." },
      { status: 502 },
    );
  }

  const summary = (await response.json()) as {
    title?: string;
    extract?: string;
    timestamp?: string;
    content_urls?: { desktop?: { page?: string } };
  };
  const extract = summary.extract?.trim() || null;
  const wikiUrl = summary.content_urls?.desktop?.page;

  return NextResponse.json({
    query: name,
    found: Boolean(extract),
    title: summary.title || name,
    educationalNotice,
    whatIsIt: extract,
    whatIsItUsedFor: null,
    howDoesItWork: null,
    activeIngredients: null,
    commonSideEffects: null,
    precautions: null,
    drugInteractions: null,
    registeredReference: null,
    sources: [
      ...(wikiUrl
        ? [{ name: "Wikipedia", url: wikiUrl, lastUpdated: summary.timestamp || null }]
        : []),
      {
        name: "WHO Essential Medicines & Safety",
        url: "https://www.who.int/health-topics/medicines",
        lastUpdated: null,
      },
      {
        name: "CDSCO India Official Portal",
        url: "https://cdsco.gov.in/",
        lastUpdated: null,
      },
    ],
  });
}

async function getMedicineInfoFallback(name: string) {
  if (!/^[A-Za-z0-9\s\-()+.,/]{2,120}$/.test(name)) {
    return NextResponse.json({ error: "Invalid medicine name." }, { status: 400 });
  }

  try {
    return await getWikipediaSummary(name);
  } catch {
    return NextResponse.json(
      { error: "Medicine information is temporarily unavailable. Please try again." },
      { status: 502 },
    );
  }
}

export async function GET(request: NextRequest, context: Context) {
  const { path } = await context.params;
  if (path[0] === "info" && path.length === 2) {
    try {
      const upstream = new URL(
        `${apiUrl}/api/medicine/${path.map(encodeURIComponent).join("/")}`,
      );
      upstream.search = request.nextUrl.search;
      const response = await fetch(upstream, {
        cache: "no-store",
        signal: AbortSignal.timeout(5_000),
      });
      if (response.status !== 404) {
        const data = await response.arrayBuffer();
        return new NextResponse(data, {
          status: response.status,
          headers: {
            "content-type":
              response.headers.get("content-type") || "application/json",
          },
        });
      }
    } catch {
      // Use the public educational source if the optional backend is unavailable.
    }

    return getMedicineInfoFallback(path[1]);
  }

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
