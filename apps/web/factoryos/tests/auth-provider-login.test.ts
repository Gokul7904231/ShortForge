import { describe, it, expect, vi, beforeEach } from "vitest";

const harness = vi.hoisted(() => ({
  index: 0,
  states: [] as any[],
  contextValue: null as any,
  loginWithEmail: vi.fn(),
  loginWithGoogle: vi.fn(),
  logout: vi.fn(),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    useState: (initial: any) => {
      const idx = harness.index++;
      if (!(idx in harness.states)) harness.states[idx] = initial;
      const setState = (value: any) => {
        harness.states[idx] = typeof value === "function" ? value(harness.states[idx]) : value;
      };
      return [harness.states[idx], setState];
    },
    useEffect: () => {},
  };
});

vi.mock("@/lib/auth/hooks", () => ({
  AuthContext: {
    Provider: (props: any) => {
      harness.contextValue = props.value;
      return props.children;
    },
  },
  useAuth: () => harness.contextValue,
}));

vi.mock("@/lib/auth/AuthService", () => ({
  AuthService: {
    loginWithEmail: harness.loginWithEmail,
    loginWithGoogle: harness.loginWithGoogle,
    logout: harness.logout,
  },
}));

import { AuthProvider } from "@/lib/auth/providers";

function renderProvider() {
  harness.index = 0;
  const element: any = AuthProvider({ children: null as any });
  return element.props.value;
}

describe("AuthProvider login state refresh", () => {
  beforeEach(() => {
    harness.index = 0;
    harness.states = [];
    harness.contextValue = null;
    harness.loginWithEmail.mockReset();
    harness.loginWithGoogle.mockReset();
    harness.logout.mockReset();
  });

  it("forwards admin targetRole and exposes the authenticated admin user", async () => {
    const admin = { uid: "admin_uid", email: "admin@example.com", role: "ADMIN" };
    harness.loginWithEmail.mockResolvedValue({ success: true, data: { user: admin } });

    const context = renderProvider();
    const result = await context.loginWithEmail("admin@example.com", "ValidPassword123!", "ADMIN");
    expect(result.success).toBe(true);
    expect(harness.loginWithEmail).toHaveBeenCalledWith("admin@example.com", "ValidPassword123!", "ADMIN");

    const refreshed = renderProvider();
    expect(refreshed.user).toEqual(admin);
    expect(refreshed.hasRole("ADMIN")).toBe(true);
  });

  it("forwards admin targetRole for Google sign-in", async () => {
    const owner = { uid: "owner_uid", email: "owner@example.com", role: "OWNER" };
    harness.loginWithGoogle.mockResolvedValue({ success: true, data: { user: owner } });

    const context = renderProvider();
    await context.loginWithGoogle("ADMIN");
    expect(harness.loginWithGoogle).toHaveBeenCalledWith("ADMIN");

    const refreshed = renderProvider();
    expect(refreshed.user).toEqual(owner);
    expect(refreshed.hasRole("ADMIN")).toBe(true);
  });
});
