"use client";

import { createContext, useContext } from "react";
import { AdminUser, UserRole, AuthState } from "./types";

export interface AuthContextType extends AuthState {
  loginWithEmail: (email: string, pass: string, targetRole?: "USER" | "ADMIN") => Promise<{ success: boolean; error?: string }>;
  loginWithGoogle: (targetRole?: "USER" | "ADMIN") => Promise<{ success: boolean; error?: string }>;
  resetPassword: (email: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  hasRole: (requiredRole: UserRole) => boolean;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an <AuthProvider>");
  }
  return context;
}
