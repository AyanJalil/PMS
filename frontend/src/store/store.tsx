import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { User } from '../types';

interface AuthState {
  isAuthenticated: boolean;
  userDetails: User | null;
  token: string | null;
  login: (userDetails: User, token: string) => void;
  logout: () => void;
}

const useStore = create<AuthState>()(
  persist(
    (set) => ({
      isAuthenticated: false,
      userDetails: null,
      token: null,
      login: (userDetails, token) =>
        set({ isAuthenticated: true, userDetails, token }),
      logout: () => set({ isAuthenticated: false, userDetails: null, token: null }),
    }),
    {
      // services/config.ts fetchToken() reads the token from this key.
      name: 'auth-storage',
      storage: createJSONStorage(() => localStorage),
    },
  ),
);

export default useStore;
