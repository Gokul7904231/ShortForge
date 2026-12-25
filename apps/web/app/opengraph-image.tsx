import { ImageResponse } from "next/og";

export const runtime = "edge";
export const alt = "ShortForge — Autonomous AI Video Factory";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "flex-start",
          background: "linear-gradient(135deg, #07090e 0%, #0f172a 55%, #111827 100%)",
          padding: "72px 84px",
          fontFamily: "sans-serif",
          color: "#f8fafc",
          position: "relative",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "12px",
            marginBottom: "28px",
            padding: "8px 18px",
            borderRadius: "9999px",
            border: "1px solid rgba(56, 189, 248, 0.35)",
            background: "rgba(56, 189, 248, 0.1)",
            color: "#7dd3fc",
            fontSize: "20px",
            fontWeight: 600,
            letterSpacing: "0.08em",
            textTransform: "uppercase",
          }}
        >
          shortforge.gokul.software
        </div>
        <div
          style={{
            fontSize: "88px",
            fontWeight: 800,
            letterSpacing: "-0.03em",
            lineHeight: 1.05,
            marginBottom: "22px",
            color: "#ffffff",
          }}
        >
          ShortForge
        </div>
        <div
          style={{
            fontSize: "34px",
            fontWeight: 500,
            lineHeight: 1.3,
            color: "#cbd5e1",
            maxWidth: "900px",
          }}
        >
          Autonomous AI Video Factory — One idea in, one verified Short out
        </div>
      </div>
    ),
    { ...size }
  );
}
