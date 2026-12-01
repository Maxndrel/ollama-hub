export class HubError extends Error {
  public readonly code: string;

  public constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
  }
}

export class ValidationError extends HubError {
  public constructor(message: string, options?: ErrorOptions) {
    super("VALIDATION_ERROR", message, options);
  }
}

export class StorageError extends HubError {
  public constructor(message: string, options?: ErrorOptions) {
    super("STORAGE_ERROR", message, options);
  }
}

export class EntityNotFoundError extends HubError {
  public constructor(entity: string, id: string) {
    super("NOT_FOUND", `${entity} not found: ${id}`);
  }
}
