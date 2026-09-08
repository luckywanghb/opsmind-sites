export class ConfigError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message = code) {
    super(message);
    this.name = 'ConfigError';
    this.status = status;
    this.code = code;
  }
}

export class ConfigValidationError extends ConfigError {
  constructor(message = 'configuration request is invalid') {
    super(422, 'CONFIG_VALIDATION_FAILED', message);
    this.name = 'ConfigValidationError';
  }
}

export class ConfigRevisionConflictError extends ConfigError {
  constructor() {
    super(409, 'CONFIG_REVISION_CONFLICT', 'configuration revision is stale');
    this.name = 'ConfigRevisionConflictError';
  }
}

export class ConfigVersionNotFoundError extends ConfigError {
  constructor() {
    super(404, 'CONFIG_VERSION_NOT_FOUND', 'configuration version does not exist');
    this.name = 'ConfigVersionNotFoundError';
  }
}

export class ConfigPersistenceError extends ConfigError {
  constructor() {
    super(503, 'CONFIG_PERSISTENCE_UNAVAILABLE', 'configuration storage is unavailable');
    this.name = 'ConfigPersistenceError';
  }
}

export class FeedbackValidationError extends ConfigError {
  constructor(message = 'feedback request is invalid') {
    super(422, 'FEEDBACK_VALIDATION_FAILED', message);
    this.name = 'FeedbackValidationError';
  }
}

export class FeedbackNotFoundError extends ConfigError {
  constructor() {
    super(404, 'FEEDBACK_NOT_FOUND', 'feedback does not exist');
    this.name = 'FeedbackNotFoundError';
  }
}

export class FeedbackRunNotFoundError extends ConfigError {
  constructor() {
    super(404, 'RUN_NOT_FOUND', 'run does not exist');
    this.name = 'FeedbackRunNotFoundError';
  }
}

export class FeedbackConflictError extends ConfigError {
  constructor() {
    super(409, 'FEEDBACK_CONFLICT', 'feedback already exists');
    this.name = 'FeedbackConflictError';
  }
}

export class FeedbackPersistenceError extends ConfigError {
  constructor() {
    super(503, 'FEEDBACK_PERSISTENCE_UNAVAILABLE', 'feedback storage is unavailable');
    this.name = 'FeedbackPersistenceError';
  }
}

