import { call } from './config';
import type { User } from '../types';

export const userLogin = (payload: { email: string; password: string }) =>
  call<{ token: string; user: User }>('auth/login', 'post', payload, false);

export const userLogout = () => call('auth/logout', 'post', {});

export const getMe = () => call<User>('auth/me', 'get');
