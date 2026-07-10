import { describe, it, expect } from 'vitest';
import {
  PLAN_CAPS,
  PLAN_ORDER,
  PLAN_DISPLAY_NAMES,
  normalizePlan,
  LEGACY_PLAN_ALIAS,
  type Plan,
} from '../src/plans.js';

describe('PLAN_CAPS', () => {
  it('has an entry for every plan in PLAN_ORDER', () => {
    for (const plan of PLAN_ORDER) {
      expect(PLAN_CAPS[plan]).toBeDefined();
    }
  });

  it('has display names for every plan', () => {
    for (const plan of PLAN_ORDER) {
      expect(PLAN_DISPLAY_NAMES[plan]).toBeTruthy();
    }
  });

  it('quotas are monotonically increasing trial → personal → business', () => {
    expect(PLAN_CAPS.personal.memoryOpsPerMonth).toBeGreaterThan(PLAN_CAPS.trial.memoryOpsPerMonth);
    expect(PLAN_CAPS.business.memoryOpsPerMonth).toBeGreaterThan(PLAN_CAPS.personal.memoryOpsPerMonth);
    expect(PLAN_CAPS.business.workspaces).toBeGreaterThan(PLAN_CAPS.personal.workspaces);
  });

  it('custom is Infinity on all caps', () => {
    expect(PLAN_CAPS.custom.workspaces).toBe(Infinity);
    expect(PLAN_CAPS.custom.memoryOpsPerMonth).toBe(Infinity);
    expect(PLAN_CAPS.custom.seats).toBe(Infinity);
    expect(PLAN_CAPS.custom.storageBytes).toBe(Infinity);
  });
});

describe('normalizePlan', () => {
  it('returns trial for null / undefined / empty', () => {
    expect(normalizePlan(null)).toBe('trial');
    expect(normalizePlan(undefined)).toBe('trial');
    expect(normalizePlan('')).toBe('trial');
  });

  it('passes through current plan ids', () => {
    expect(normalizePlan('trial')).toBe('trial');
    expect(normalizePlan('personal')).toBe('personal');
    expect(normalizePlan('business')).toBe('business');
    expect(normalizePlan('custom')).toBe('custom');
  });

  it('maps legacy ids to their current equivalents', () => {
    expect(normalizePlan('dev')).toBe('personal');
    expect(normalizePlan('team')).toBe('business');
    expect(normalizePlan('pro')).toBe('business');
    expect(normalizePlan('enterprise')).toBe('custom');
  });

  it('unknown plan id falls back to trial', () => {
    expect(normalizePlan('garbage')).toBe('trial');
  });

  it('LEGACY_PLAN_ALIAS maps cover all legacy keys', () => {
    expect(LEGACY_PLAN_ALIAS.dev).toBe('personal');
    expect(LEGACY_PLAN_ALIAS.team).toBe('business');
    expect(LEGACY_PLAN_ALIAS.pro).toBe('business');
    expect(LEGACY_PLAN_ALIAS.enterprise).toBe('custom');
  });
});
