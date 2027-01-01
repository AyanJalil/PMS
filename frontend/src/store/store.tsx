import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { DrawerSession, ReceiptSettings, User } from '../types';
import usePosQueue from './posQueue';

interface AuthState {
  isAuthenticated: boolean;
  userDetails: User | null;
  token: string | null;
  login: (userDetails: User, token: string) => void;
  // Fresh details from the server (e.g. a shift the admin changed).
  setUserDetails: (userDetails: User) => void;
  // The open shift at the counter (null = none, undefined = not loaded yet).
  shift?: DrawerSession | null;
  setShift: (shift: DrawerSession | null) => void;
  // The bill text (kept between visits so a bill can print straight away).
  receipt?: ReceiptSettings;
  setReceipt: (receipt: ReceiptSettings) => void;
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
      setUserDetails: (userDetails) => set({ userDetails }),
      shift: undefined,
      setShift: (shift) => set({ shift }),
      receipt: undefined,
      setReceipt: (receipt) => set({ receipt }),
      logout: () => {
        // Bills on hold at the cash counter end with the session.
        usePosQueue.getState().reset();
        set({ isAuthenticated: false, userDetails: null, token: null, shift: undefined });
      },
    }),
    {
      // services/config.ts fetchToken() reads the token from this key.
      name: 'auth-storage',
      storage: createJSONStorage(() => localStorage),
      // The shift is always read fresh from the server.
      partialize: ({ shift: _shift, ...rest }) => rest,
    },
  ),
);

export default useStore;
