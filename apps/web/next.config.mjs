import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  // The control plane runs here (Vercel): /api/generate-video admits the job and
  // dispatches it to the orchestrator over ORCHESTRATOR_URL. Do not proxy /api
  // back to the orchestrator, or admission stops happening on this host.
  // React Compiler is a build-time Babel pass that needs ~5 GB of heap on this
  // app; small hosts set NEXT_DISABLE_REACT_COMPILER=1 to build without it.
  reactCompiler:
    process.env.NEXT_DISABLE_REACT_COMPILER !== '1' && process.env.NODE_ENV === 'production',
  typescript: {
    // Separate type-checking from Next.js build for Render Free 512MB RAM compatibility
    ignoreBuildErrors: true,
  },
  // Windows CI: sharp native binary may be missing — avoid Image Optimization requiring it during prerender
  images: { unoptimized: true },
  onDemandEntries: {
    maxInactiveAge: 60 * 1000,
    pagesBufferLength: 5,
  },
  serverExternalPackages: [
    'sqlite3',
    'better-sqlite3',
    '@xenova/transformers',
    '@daytona/sdk',
    'firebase-admin',
    'googleapis',
    'cloudinary',
    'nodemailer',
    'sharp',
    'esbuild',
    '@resvg/resvg-js',
  ],
  experimental: {
    middlewareClientMaxBodySize: '100mb',
    optimizePackageImports: [
      'lucide-react',
      'framer-motion',
      'recharts',
      '@tanstack/react-query',
    ],
  },
  turbopack: {
    root: __dirname,
  },
  outputFileTracingIncludes: {
    '*': [
      './node_modules/@firebase/util/**/*',
      './node_modules/@firebase/component/**/*',
      './node_modules/@firebase/logger/**/*',
      './node_modules/next/dist/compiled/stacktrace-parser/**/*',
      './node_modules/@swc/helpers/**/*',
      './node_modules/google-auth-library/node_modules/gaxios/build/cjs/src/util.cjs',
      './node_modules/google-auth-library/build/src/shared.cjs',
      './node_modules/@google-cloud/storage/build/cjs/src/package-json-helper.cjs',
      './node_modules/fetch-blob/streams.cjs',
      './node_modules/fast-xml-parser/**/*',
      './node_modules/lodash.camelcase/**/*',
      './node_modules/lodash.clonedeep/**/*',
      './node_modules/@google-cloud/storage/node_modules/gcp-metadata/**/*',
      './node_modules/google-auth-library/node_modules/gcp-metadata/**/*',
      './node_modules/google-gax/node_modules/gcp-metadata/**/*',
      './node_modules/json-bigint/**/*',
      './node_modules/bignumber.js/**/*',
      './node_modules/bson/**/*',
      './node_modules/mongodb/**/*',
      // EngineDiscovery scans this directory at request time; the control
      // plane admits jobs on Vercel, where only traced files exist.
      './content-engines/**/*',
    ],
  },
  outputFileTracingExcludes: {
    '*': [
      // ── Native modules excluded from edge/worker bundles ────────────────
      '**/*@xenova*/**',
      '**/*sharp*/**',
      '**/*@img*/**',
      '**/*.c',
      '**/*.h',
      '**/*.cc',
      '**/*.cpp',
      // ── Python / venv / local-render runtime assets ─────────────────────
      '**/venv/**/*',
      '**/.venv/**/*',
      '**/local-ai/scripts/**/*',
      '**/local-ai/output/**/*',
      // ── Generated / runtime output (never served from Worker) ───────────
      '**/generated/**/*',
      '**/data/**/*',                             // render proofs, AI doctor reports
      '**/scratch/**/*',                           // stability test WAVs etc.
      // ── SQLite source (C/H headers traced by sqlite3 npm package) ────────
      '**/node_modules/sqlite3/deps/**/*',
      // ── Demo / seed media in public (large, served by CDN not Worker) ──
      '**/public/**/*.mp4',
      '**/public/**/*.mov',
      '**/public/**/*.avi',
      '**/public/**/*.wav',
      // ── Benchmarks / telemetry databases ────────────────────────────────
      '**/*.db',
      '**/*.db-journal',
      '**/*.db-wal',
      '**/*.db-shm',
    ],
  },
  webpack: (config, { isServer }) => {
    config.watchOptions = {
      ignored: [
        "**/node_modules/**",
        "**/.git/**",
        "**/.next/**",
        "**/data/**",
        "**/renders/**",
        "**/venv/**",
        "**/.venv/**",
        "**/.tmp/**",
        "**/.factoryos/**",
        "**/config/**",
        "**/generated/**",
        "**/cache/**",
        "**/telemetry/**",
        "**/logs/**",
        "**/uploads/**",
        "**/benchmarks/**",
        "**/events/**",
        "**/runtime/**",
        "**/tmp/shortfactory/**",
        "**/data/scene-cache/**",
        "**/*.mp4",
        "**/*.mov",
        "**/*.webm",
        "**/*.wav",
        "**/*.db",
        "**/*.db-journal",
        "**/*.db-wal",
        "**/*.db-shm",
      ],
    };
    // Prevent native-only modules from being bundled by webpack
    // sqlite3 uses native bindings — it's loaded conditionally at runtime
    config.externals = config.externals || [];
    if (isServer) {
      config.externals.push('sqlite3');
      config.externals.push('better-sqlite3');
      config.externals.push('@xenova/transformers');
      config.externals.push('@resvg/resvg-js');
    }
    // Suppress "critical dependency" warnings from dynamic require()
    config.module.exprContextCritical = false;
    return config;
  },
  async rewrites() {
    if (process.env.ENABLE_BOX1_API_PROXY !== "1") {
      return { beforeFiles: [] };
    }
    const box1Origin = (
      process.env.BOX1_PUBLIC_URL ||
      "https://3000-agq3mvsv7rj7orgrsuc3v2zwea.instabox.tech"
    ).replace(/\/+$/, "");
    return {
      beforeFiles: [
        {
          source: "/api/:path*",
          destination: `${box1Origin}/api/:path*`,
        },
      ],
    };
  },
};

export default nextConfig;
