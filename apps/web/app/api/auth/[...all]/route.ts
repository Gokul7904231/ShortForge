import { NextResponse } from "next/server";

function retired() {
  return NextResponse.json(
    { error: "Legacy auth endpoint retired. Use Firebase session auth." },
    { status: 410 },
  );
}

export const GET = retired;
export const POST = retired;
