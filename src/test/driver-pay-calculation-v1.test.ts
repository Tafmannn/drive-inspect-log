import { describe, expect, it } from 'vitest';
import { calculateDriverPayV1 } from '@/features/driver-pay/calculationV1';
import vectors from '../../supabase/tests/fixtures/driver-pay-calc-v1.json';

describe('driver pay v1 shared SQL/TypeScript golden vectors', () => {
  for (const vector of vectors) {
    it(vector.id, () => {
      const run = () => calculateDriverPayV1(vector.rules, vector.terms, vector.context);
      if (vector.expectedError) expect(run).toThrow(new Error(vector.expectedError));
      else expect(run()).toEqual(vector.expected);
    });
  }
});
