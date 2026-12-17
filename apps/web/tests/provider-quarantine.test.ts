import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PexelsProvider,
  PixabayProvider,
  ProviderFramework,
  PROVIDER_DISABLED_KEY_ISSUANCE_PAUSED,
} from "@/lib/visual-assets/ProviderFramework";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("stock provider quarantine (key issuance paused)", () => {
  it("quarantines Pexels without deleting it", async () => {
    vi.stubEnv("PEXELS_API_KEY", "some-key");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const provider = new PexelsProvider();
    expect(provider.disabledReason).toBe(PROVIDER_DISABLED_KEY_ISSUANCE_PAUSED);
    expect(await provider.search("mountain", 3)).toEqual([]);
    expect(await provider.health()).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("quarantines Pixabay without deleting it", async () => {
    vi.stubEnv("PIXABAY_API_KEY", "some-key");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const provider = new PixabayProvider();
    expect(provider.disabledReason).toBe(PROVIDER_DISABLED_KEY_ISSUANCE_PAUSED);
    expect(await provider.search("mountain", 3)).toEqual([]);
    expect(await provider.health()).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("registers flag-icons as an enabled provider", () => {
    const framework = new ProviderFramework();
    const flags = framework.getProvider("flag-icons");
    expect(flags).toBeDefined();
    expect(flags?.disabledReason).toBeUndefined();
  });
});