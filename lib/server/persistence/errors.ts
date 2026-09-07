/**
 * Public persistence errors deliberately contain only a stable code and a
 * sanitized message.  Callers may log the class/code, but must never expose a
 * database driver's message or cause to a browser response.
 */
export class PersistenceError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'PersistenceError';
    this.code = code;
  }
}

export class ConversationPersistenceError extends PersistenceError {
  constructor(
    message = 'conversation persistence is unavailable',
    code = 'CONVERSATION_PERSISTENCE_UNAVAILABLE',
  ) {
    super(code, message);
    this.name = 'ConversationPersistenceError';
  }
}

export class ConversationNotFoundError extends ConversationPersistenceError {
  constructor(message = 'conversation was not found') {
    super(message, 'CONVERSATION_NOT_FOUND');
    this.name = 'ConversationNotFoundError';
  }
}

export class ConversationConflictError extends ConversationPersistenceError {
  constructor(
    message = 'conversation has an active or changed run',
    code = 'CONVERSATION_CONFLICT',
  ) {
    super(message, code);
    this.name = 'ConversationConflictError';
  }
}

export class ConversationIdentityConflictError extends ConversationConflictError {
  constructor(message = 'conversation identity does not match') {
    super(message, 'CONVERSATION_IDENTITY_CONFLICT');
    this.name = 'ConversationIdentityConflictError';
  }
}

export class ConversationDataIntegrityError extends ConversationPersistenceError {
  constructor(message = 'stored conversation data is invalid') {
    super(message, 'CONVERSATION_DATA_INTEGRITY_ERROR');
    this.name = 'ConversationDataIntegrityError';
  }
}

export class IncompatibleConversationSchemaError extends ConversationPersistenceError {
  constructor(message = 'conversation schema is incompatible') {
    super(message, 'CONVERSATION_SCHEMA_INCOMPATIBLE');
    this.name = 'IncompatibleConversationSchemaError';
  }
}

export class RunPersistenceError extends PersistenceError {
  constructor(
    message = 'run persistence is unavailable',
    code = 'RUN_PERSISTENCE_UNAVAILABLE',
  ) {
    super(code, message);
    this.name = 'RunPersistenceError';
  }
}

export class RunAlreadyExistsError extends RunPersistenceError {
  constructor(message = 'run or request identifier already exists') {
    super(message, 'RUN_ALREADY_EXISTS');
    this.name = 'RunAlreadyExistsError';
  }
}

export class RunStateConflictError extends RunPersistenceError {
  constructor(message = 'run is missing or already terminal') {
    super(message, 'RUN_STATE_CONFLICT');
    this.name = 'RunStateConflictError';
  }
}

export class RunDataIntegrityError extends RunPersistenceError {
  constructor(message = 'stored run data is invalid') {
    super(message, 'RUN_DATA_INTEGRITY_ERROR');
    this.name = 'RunDataIntegrityError';
  }
}

export class IncompatibleRunSchemaError extends RunPersistenceError {
  constructor(message = 'run schema is incompatible') {
    super(message, 'RUN_SCHEMA_INCOMPATIBLE');
    this.name = 'IncompatibleRunSchemaError';
  }
}

export function isPersistenceError(value: unknown): value is PersistenceError {
  return value instanceof PersistenceError;
}
