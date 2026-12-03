import { NextResponse } from "next/server";

const apiUrl = process.env.API_URL || "http://localhost:8000";

const regulations = [
  {
    id: "dca-1940",
    name: "Drugs and Cosmetics Act, 1940",
    authority: "Ministry of Health & Family Welfare, Government of India",
    summary:
      "The principal Indian statute governing the import, manufacture, distribution and sale of drugs and cosmetics.",
    whyItMatters:
      "It establishes quality and safety controls and provisions concerning misbranded, adulterated and spurious drugs.",
    officialReferenceLabel: "India Code — Drugs and Cosmetics Act",
    officialReferenceUrl: "https://www.indiacode.nic.in/handle/123456789/1480",
  },
  {
    id: "drugs-rules-1945",
    name: "Drugs Rules, 1945 (as amended)",
    authority: "Central Government / CDSCO",
    summary:
      "Rules made under the Act covering matters such as licensing, labelling, sale and distribution, and specific medicine schedules.",
    whyItMatters:
      "The rules set requirements that affect how medicines are manufactured, labelled, supplied and handled.",
    officialReferenceLabel: "CDSCO — Acts and Rules",
    officialReferenceUrl: "https://cdsco.gov.in/opencms/opencms/en/Acts-Rules/",
  },
  {
    id: "cdsco-dcgi",
    name: "CDSCO and the Drug Controller General of India",
    authority: "Directorate General of Health Services, MoHFW",
    summary:
      "CDSCO is India's central drug regulatory organization. The DCGI leads CDSCO and performs functions assigned under applicable drug laws.",
    whyItMatters:
      "Official CDSCO notices and decisions are important references for approvals, standards and national safety alerts.",
    officialReferenceLabel: "CDSCO Official Portal",
    officialReferenceUrl: "https://cdsco.gov.in/",
  },
  {
    id: "state-drug-control",
    name: "State Drug Control Departments",
    authority: "State and Union Territory authorities",
    summary:
      "State and Union Territory drug-control authorities carry out licensing and enforcement functions within their jurisdictions.",
    whyItMatters:
      "Consumers and businesses may need to contact the relevant state authority about local licensing, inspections or complaints.",
    officialReferenceLabel: "CDSCO — State Drug Control Directory",
    officialReferenceUrl:
      "https://cdsco.gov.in/opencms/opencms/en/About-us/State-Drugs-Control/",
  },
  {
    id: "schedules",
    name: "Schedule H, H1 and X medicines",
    authority: "Drugs Rules, 1945",
    summary:
      "These schedules identify medicines subject to prescription and/or additional sale and record-keeping controls. The exact requirements depend on the applicable rule and product.",
    whyItMatters:
      "Check the pack and follow the prescription and dispensing requirements; do not self-medicate with prescription medicines.",
    officialReferenceLabel: "CDSCO — Acts, Rules and Schedules",
    officialReferenceUrl: "https://cdsco.gov.in/opencms/opencms/en/Acts-Rules/",
  },
  {
    id: "labelling",
    name: "Labelling and packaging",
    authority: "Drugs Rules, 1945 and applicable amendments",
    summary:
      "Applicable rules specify medicine labelling particulars. Requirements vary by product and may change through amendments and notifications.",
    whyItMatters:
      "Consumers can compare the printed product, manufacturer, batch and date details with a registry record and seek advice if they differ.",
    officialReferenceLabel: "CDSCO — Acts and Rules",
    officialReferenceUrl: "https://cdsco.gov.in/opencms/opencms/en/Acts-Rules/",
  },
  {
    id: "manufacturing-licence",
    name: "Manufacturing licences and GMP",
    authority: "State Licensing Authorities / CDSCO",
    summary:
      "Drug manufacturing must follow applicable licensing conditions and Good Manufacturing Practice requirements, including relevant provisions of the Drugs Rules.",
    whyItMatters:
      "A licence detail on a pack can be checked against the relevant authority; this website cannot validate a licence by itself.",
    officialReferenceLabel: "CDSCO — Acts and Rules",
    officialReferenceUrl: "https://cdsco.gov.in/opencms/opencms/en/Acts-Rules/",
  },
  {
    id: "batch-expiry",
    name: "Batch number and expiry details",
    authority: "Drugs Rules, 1945 and applicable labelling requirements",
    summary:
      "Applicable packaging rules require specified batch and date particulars. Consult current rules for the product-specific requirements.",
    whyItMatters:
      "Batch and expiry details help identify affected stock and are essential when checking a recall or reporting a concern.",
    officialReferenceLabel: "India Code — Drugs and Cosmetics Act",
    officialReferenceUrl: "https://www.indiacode.nic.in/handle/123456789/1480",
  },
  {
    id: "recalls-alerts",
    name: "Drug recalls and safety alerts",
    authority: "CDSCO / Indian Pharmacopoeia Commission",
    summary:
      "Authorities publish safety communications, including Not of Standard Quality alerts and other drug-related notices.",
    whyItMatters:
      "Consumers and pharmacies should check official notices and follow the directions issued for an affected product or batch.",
    officialReferenceLabel: "CDSCO — Alerts and Notifications",
    officialReferenceUrl:
      "https://cdsco.gov.in/opencms/opencms/en/Notifications/Alerts/",
  },
  {
    id: "spurious-drugs",
    name: "Spurious and adulterated drug provisions",
    authority: "Drugs and Cosmetics Act, 1940 (including Sections 17B and 27)",
    summary:
      "The Act defines spurious drugs and provides offences and penalties for specified prohibited activities.",
    whyItMatters:
      "If a pack appears altered or its details do not match, do not rely on a database result alone; contact a pharmacist or the relevant authority.",
    officialReferenceLabel: "India Code — Drugs and Cosmetics Act",
    officialReferenceUrl: "https://www.indiacode.nic.in/handle/123456789/1480",
  },
];

function localRegulationsResponse() {
  return NextResponse.json({
    country: "India",
    title: "Drug Regulations in India",
    disclaimer:
      "This is general educational information, not legal advice. Laws and notifications can change; consult current official sources or a qualified professional.",
    regulations,
    sources: [
      "India Code",
      "Central Drugs Standard Control Organisation (CDSCO)",
      "Indian Pharmacopoeia Commission",
    ],
  });
}

export async function GET() {
  try {
    const response = await fetch(`${apiUrl}/api/regulations`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    if (response.status === 404) return localRegulationsResponse();

    const data = await response.arrayBuffer();
    return new NextResponse(data, {
      status: response.status,
      headers: {
        "content-type":
          response.headers.get("content-type") || "application/json",
      },
    });
  } catch {
    return localRegulationsResponse();
  }
}
