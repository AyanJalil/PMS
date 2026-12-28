import { call, toQuery } from './config';
import type { Patient, PatientHistory, PatientPayload } from '../types';

export const getPatients = (search = '') =>
  call<Patient[]>(`patients${toQuery({ search })}`, 'get');

export const createPatient = (payload: PatientPayload) =>
  call<Patient>('patients', 'post', payload);

export const updatePatient = (id: string, payload: PatientPayload) =>
  call<Patient>(`patients/${id}`, 'put', payload);

export const getPatientHistory = (id: string) =>
  call<PatientHistory>(`patients/${id}/history`, 'get');
