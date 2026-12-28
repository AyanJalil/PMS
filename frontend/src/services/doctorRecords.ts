import { call, toQuery } from './config';
import type { DoctorRecord } from '../types';

// Doctors always get their own record; staff pass doctorId ('' = all doctors).
export const getDoctorRecord = (params: { from: string; to: string; doctorId?: string }) =>
  call<DoctorRecord>(`doctor-records${toQuery(params)}`, 'get');
