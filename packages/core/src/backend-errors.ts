export class BackendError extends Error {
  public constructor(message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = new.target.name;
  }
}

/** The server could not be reached, or the request timed out. */
export class BackendUnavailableError extends BackendError {
  public readonly kind = "unavailable";
}

/** HTTP 404: the model (or resource) does not exist. */
export class ModelNotFoundError extends BackendError {
  public readonly kind = "model_not_found";
  public readonly model: string | undefined;

  public constructor(message: string, model?: string, cause?: unknown) {
    super(message, cause);
    this.model = model;
  }
}

/** HTTP 503: the server's queue is full. */
export class BackendOverloadedError extends BackendError {
  public readonly kind = "overloaded";
}

/** The caller aborted the request. */
export class RequestAbortedError extends BackendError {
  public readonly kind = "aborted";
}

/** The server replied with something we could not understand. */
export class BackendProtocolError extends BackendError {
  public readonly kind = "protocol";
}
