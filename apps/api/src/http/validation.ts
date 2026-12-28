import { Body, Query } from '@nestjs/common';
import type { z } from 'zod';
import { ProblemException } from './problem.js';

function parser(schema: z.ZodType) {
  return {
    transform(value: unknown): unknown {
      const result = schema.safeParse(value ?? {});
      if (result.success) return result.data;
      const fields = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))];
      throw new ProblemException(400, 'invalid_input', 'Some values are not valid', { fields });
    },
  };
}

/** The request body, checked against a schema from @coderog/contracts. */
export const ValidBody = (schema: z.ZodType) => Body(parser(schema));
export const ValidQuery = (schema: z.ZodType) => Query(parser(schema));
