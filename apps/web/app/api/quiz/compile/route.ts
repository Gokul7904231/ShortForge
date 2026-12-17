import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json(
    { error: "Deprecated legacy render endpoint. Use POST /api/generate-video." },
    { status: 410 }
  );
}
