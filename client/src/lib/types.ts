export type Role = "ADMIN" | "MANAGER" | "HOST";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  // Runs Dinovo itself: can add restaurants, but not see into them.
  isPlatformAdmin?: boolean;
}
