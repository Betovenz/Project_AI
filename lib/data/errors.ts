export class DataError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "DataError";
  }
}

export function requireNonEmpty(value: unknown, field: string) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new DataError(400, "VALIDATION_ERROR", `${field} is required`);
  }

  return value.trim();
}
