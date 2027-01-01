import axios, { AxiosRequestConfig } from 'axios';
import { mockRequest } from './mock/server';
import { removeToken } from '../utils/common';
import type { ApiResponse } from '../types';

// The API address. Set VITE_API_URL (e.g. in Vercel) to the deployed
// backend, like https://pms-backend.vercel.app/api/. Local default below.
export const api = (import.meta.env.VITE_API_URL || 'http://localhost:3000/api/').replace(/\/?$/, '/');

// false: talk to the real API in ../backend (run it first, see its README).
// true: every request is answered by services/mock in the browser
// (localStorage), same URLs and responses as the backend. Handy for UI work
// without a database.
export const USE_MOCK = false;

export const fetchToken = async () => {
  const storedData = localStorage.getItem('auth-storage');
  return storedData ? JSON.parse(storedData)?.state?.token : null;
};

export const request = (
  url: string,
  type: string,
  data: any,
  headers: any,
  formData: any,
  extraConfig: AxiosRequestConfig = {},
) =>
  new Promise(async (resolve, reject) => {
    const requestObj: AxiosRequestConfig = {
      method: type,
      url: api + url,
      headers: {
        'content-type': formData ? 'multipart/form-data' : 'application/json',
        'x-auth-token': '',
      },
      data: {},
      ...extraConfig,
    };

    if (headers) {
      requestObj.headers!['x-auth-token'] = await fetchToken();
    }

    type !== 'get' && (requestObj.data = data ?? {});

    if (USE_MOCK) {
      mockRequest(
        url,
        type,
        requestObj.data,
        requestObj.headers!['x-auth-token'],
      ).then(resolve, reject);
      return;
    }

    axios(requestObj).then(resolve, reject);
  });

/**
 * The .then/.catch every HVAC service function repeats, in one place:
 * resolve to the response body, log the error, drop the session on 401.
 */
export const call = <T = any>(
  url: string,
  type: 'get' | 'post' | 'put' | 'delete',
  data: any = null,
  auth = true,
): Promise<ApiResponse<T>> =>
  request(url, type, data, auth, false)
    .then(({ data }: any) => data)
    .catch((error: any) => {
      console.error(error?.response?.data, error);
      // A signed-in request refused: the session is over. Not on sign-in
      // itself (auth = false), where 401 just means a wrong password.
      if (error?.response?.status == 401 && auth) {
        removeToken();
      }
      return (
        error?.response?.data ?? {
          success: false,
          message: 'Could not reach the server. Please try again.',
          data: null,
        }
      );
    });

export const toQuery = (params: Record<string, any>) => {
  const q = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  return q ? `?${q}` : '';
};
