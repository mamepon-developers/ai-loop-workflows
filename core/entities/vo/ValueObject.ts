/**
 * Immutable base class for domain value objects.
 * Validation is not performed on construction; callers must check `isValid()`.
 */
export abstract class ValueObject<T> {
  protected readonly value: T;

  constructor(value: T) {
    this.value = value;
  }

  /** Returns the wrapped primitive value. */
  getValue(): T {
    return this.value;
  }

  /** Returns true when the wrapped value satisfies the subclass validator. */
  isValid(): boolean {
    return this.validator(this.value);
  }

  /** Returns true when `other` is the same VO type and wraps an identical value. */
  equals(other: ValueObject<T> | null | undefined): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor !== this.constructor) return false;
    return Object.is(other.value, this.value);
  }

  protected abstract validator(value: T): boolean;
}

/** Extracts the primitive type wrapped by a value object (or passes `T` through). */
export type Primitive<T> = T extends ValueObject<infer U> ? U : T;

/** Serializes any object/DTO graph to JSON, recursively unwrapping `ValueObject` / `StructVo` instances to their underlying values. */
export function stringifyWithVo(value: unknown): string {
  return JSON.stringify(value, (_key, current: unknown) => {
    if (
      typeof current === "object" &&
      current !== null &&
      typeof (current as { toPlain?: unknown }).toPlain === "function"
    ) {
      return (current as { toPlain: () => unknown }).toPlain();
    }
    return current instanceof ValueObject ? current.getValue() : current;
  });
}
