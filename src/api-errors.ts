/**
 * Plain-object shape for API errors. Safe to JSON.stringify on the backend
 * and parse on the frontend, then pass to deserializeApiError().
 */
export type SerializedApiError = {
  name: string;
  message: string;
  status?: number;
  details?: unknown;
  isSerializableError: true;
};

export type ErrorDeserializer = (data: SerializedApiError) => SerializableError;

/** Ctor that can be registered: has a static ErrorName(). */
export type SerializableErrorCtor = {
  ErrorName(): string;
};

/**
 * Registry for API error types. Register custom error classes so they
 * serialize/deserialize correctly across backend and frontend.
 */
export const apiErrorFactory = {
  _registry: new Map<string, ErrorDeserializer>(),

  /**
   * Register an error type by its constructor. The deserializer receives
   * the parsed JSON and returns an instance of that error.
   */
  register(ctor: SerializableErrorCtor, deserialize: ErrorDeserializer): void {
    this._registry.set(ctor.ErrorName(), deserialize);
  },


  serialize(error: SerializableError): SerializedApiError {
    const ctor = error.constructor as unknown as SerializableErrorCtor;
    const name = ctor.ErrorName();
    const payload: SerializedApiError = {
      name,
      message: error.message,
      isSerializableError: true,
    };
    if (error instanceof EndpointError) payload.status = error.status;
    if (error.details !== undefined) payload.details = error.details;
    if (name === "NotFoundError" && "resource" in error && error.resource !== undefined)
      payload.details = { ...((payload.details as object) || {}), resource: error.resource };
    return payload;
  },

  deserialize(data: unknown): SerializableError | null {
    if (typeof data !== "object" || data === null || !("name" in data) || (data as any).isSerializableError !== true) {
      return null;
    }
    const errorSerialized = data as SerializedApiError;
    const name = errorSerialized.name;
    const fn = this._registry.get(name);
    if (!fn) {
      console.warn('error', errorSerialized, ' is serialized, but no error found in registry');
      return null
    }
    return fn(errorSerialized);
  },
};

export class SerializableError extends Error {
  static ErrorName(): string {
    throw new Error("Not implemented");
  }
  constructor(
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = this.constructor.name;
  }
}

/**
 * Base HTTP error class for API routes.
 * Throw these in route handlers; withApiHandler will convert them to JSON responses.
 */
export class EndpointError extends SerializableError {
  static ErrorName(): string {
    return "EndpointError";
  }
  constructor(
    public readonly status: number,
    message: string,
    details?: unknown
  ) {
    super(message, details);
    this.name = EndpointError.ErrorName();
  }
}

export class BadRequestError extends EndpointError {
  static ErrorName(): string {
    return "BadRequestError";
  }
  constructor(message: string, details?: unknown) {
    super(400, message, details);
    this.name = BadRequestError.ErrorName();
  }
}

export class UnauthorizedError extends EndpointError {
  static ErrorName(): string {
    return "UnauthorizedError";
  }
  constructor(message = "Unauthorized") {
    super(401, message);
    this.name = UnauthorizedError.ErrorName();
  }
}

export class ForbiddenError extends EndpointError {
  static ErrorName(): string {
    return "ForbiddenError";
  }
  constructor(message = "Forbidden") {
    super(403, message);
    this.name = ForbiddenError.ErrorName();
  }
}

export class NotFoundError extends EndpointError {
  static ErrorName(): string {
    return "NotFoundError";
  }
  /** Set when thrown so serialization can round-trip (e.g. new NotFoundError("User")). */
  public readonly resource?: string;
  constructor(resource: string) {
    super(404, `${resource} not found`);
    this.resource = resource;
    this.name = NotFoundError.ErrorName();
  }
}

export class ConflictError extends EndpointError {
  static ErrorName(): string {
    return "ConflictError";
  }
  constructor(message: string) {
    super(409, message);
    this.name = ConflictError.ErrorName();
  }
}

export class InternalServerError extends EndpointError {
  static ErrorName(): string {
    return "InternalServerError";
  }
  constructor(message = "An error occurred") {
    super(500, message);
    this.name = InternalServerError.ErrorName();
  }
}

// Register built-in error types
apiErrorFactory.register(BadRequestError, (d) => new BadRequestError(d.message, d.details));
apiErrorFactory.register(UnauthorizedError, (d) => new UnauthorizedError(d.message));
apiErrorFactory.register(ForbiddenError, (d) => new ForbiddenError(d.message));
apiErrorFactory.register(NotFoundError, (d) => {
  const resource =
    d.details && typeof d.details === "object" && "resource" in d.details
      ? String((d.details as { resource: unknown }).resource)
      : d.message.replace(/\s+not found$/, "");
  return new NotFoundError(resource);
});
apiErrorFactory.register(ConflictError, (d) => new ConflictError(d.message));
apiErrorFactory.register(InternalServerError, (d) => new InternalServerError(d.message));
apiErrorFactory.register(EndpointError, (d) => new EndpointError(d.status ?? 500, d.message, d.details));

/**
 * Serialize an error to a plain object for JSON response.
 * Use this in the backend before sending the response.
 */
export function serializeApiError(error: SerializableError): SerializedApiError {
  return apiErrorFactory.serialize(error);
}

/**
 * Deserialize a plain object (e.g. from a JSON response) into an error instance.
 * Use this on the frontend after parsing the API error response.
 */
export function deserializeApiError(data: unknown): SerializableError | null {
  return apiErrorFactory.deserialize(data);
}

/**
 * Rethrow a serialized error.
 * Use this on the frontend after parsing the API error response.
 */
export function rethrowSerializedError(data: unknown): void {
  const error = deserializeApiError(data);
  if (error) {
    throw error;
  }
}

/**
 * Scan a response for errors and throw them if found.
 * @param response - The response to scan for errors
 */
export const scanResponseAndThrowErrors = async (response: Response): Promise<void> => {
  let data
  try {
    data = await response.json();
  } catch (e) {
    console.error('error reading response as json for errors', e);
    data = null;
    throw e;
  }
  if (data) {
    rethrowSerializedError(data.error);
  }
};
