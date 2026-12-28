import { applyDecorators } from '@nestjs/common';
import { ApiBody, ApiQuery, ApiResponse } from '@nestjs/swagger';
import { problemSchema } from '@coderog/contracts';
import { z } from 'zod';

type OpenApiSchema = NonNullable<
  Extract<Parameters<typeof ApiResponse>[0], { schema: unknown }>['schema']
>;

const toOpenApi = (schema: z.ZodType) =>
  z.toJSONSchema(schema, { target: 'openapi-3.0' }) as OpenApiSchema;

/** Documents a successful response from the same schema the web interface uses. */
export const ApiResult = (schema: z.ZodType, status = 200) =>
  ApiResponse({ status, description: 'Success', schema: toOpenApi(schema) });

export const ApiProblems = (...statuses: number[]) =>
  applyDecorators(
    ...statuses.map((status) =>
      ApiResponse({
        status,
        description: 'Problem',
        content: { 'application/problem+json': { schema: toOpenApi(problemSchema) } },
      }),
    ),
  );

/** Documents a request body or the query string. */
export function ApiInput(schema: z.ZodType, place: 'body' | 'query' = 'body') {
  const json = z.toJSONSchema(schema, { target: 'openapi-3.0', io: 'input' });
  if (place === 'body') return ApiBody({ schema: json as OpenApiSchema });
  return applyDecorators(
    ...Object.entries(json.properties ?? {}).map(([name, property]) =>
      ApiQuery({ name, required: false, schema: property as OpenApiSchema }),
    ),
  );
}
