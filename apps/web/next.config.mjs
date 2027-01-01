import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Next spawns tsc/worker children that inherit NODE_OPTIONS. Cap child heap so the
// type-check CLI peaks ~2.4 GB RSS instead of hitting its 2560 MB parent limit.
process.env.NODE_OPTIONS = process.env.NODE_OPTIONS
  ? /--max-old-space-size=\d+/.test(process.env.NODE_OPTIONS)
    ? process.env.NODE_OPTIONS.replace(/--max-old-space-size=\d+/g, '--max-old-space-size=2304')
    : `${process.env.NODE_OPTIONS} --max-old-space-size=2304`
  : '--max-old-space-size=2304';

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  // The control plane runs here (Vercel): /api/generate-video admits the job and
  // dispatches it to the orchestrator over ORCHESTRATOR_URL. Do not proxy /api
  // back to the orchestrator, or admission stops happening on this host.
  // React Compiler is a build-time Babel pass that needs ~5 GB of heap on this
  // app; opt in explicitly on hosts with that headroom (default keeps builds <2.5 GB).
  reactCompiler:
    process.env.NEXT_ENABLE_REACT_COMPILER === '1' && process.env.NODE_ENV === 'production',
  // Keep source maps off in production to reduce build memory and output size.
  productionBrowserSourceMaps: false,
  enablePrerenderSourceMaps: false,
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
    // Bound build-time worker fan-out so page-data collection stays under 2.5 GB on box1.
    cpus: 2,
    serverSourceMaps: false,
    webpackMemoryOptimizations: true,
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
      // ── Tests, scripts, docs and local non-runtime state ────────────────
      './tests/**/*',
      './testing/**/*',
      './scripts/**/*',
      './docs/**/*',
      './factoryos/tests/**/*',
      './factoryos/eval/**/*',
      './factoryos/scripts/**/*',
      './storage/tests/**/*',
      './.factoryos/**/*',
      './.factoryos_render_cache/**/*',
      './.okf/**/*',
      './.test-vault-live-memory-fabric/**/*',
      './temp/**/*',
      './rag/**/*',
      './local-ai/**/*',
      './coverage/**/*',
      '**/*.test.ts',
      '**/*.test.tsx',
      '**/*.spec.ts',
      '**/*.tsbuildinfo',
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
