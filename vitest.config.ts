import path from "path";

// Root fallback config so `npm --prefix apps/web exec vitest run ...` from the
// repo root resolves the `@/*` alias used by apps/web FactoryOS modules.
export default {
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./apps/web"),
    },
  },
  test: {
    environment: "node",
    globals: false,
  },
};
