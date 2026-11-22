// An existing classroom without a capacity must remain unspecified if the
// administrator edits another field. Creation still starts with a suggested 30.
export const classroomCapacityDraft = (classroom?: { capacity?: number | null }): string =>
  classroom ? classroom.capacity == null ? '' : String(classroom.capacity) : '30';

// Undefined means "do not update this column"; null means invalid form input.
// Clearing an existing numeric capacity is not supported by the current API.
export const parseClassroomCapacity = (
  raw: string,
  preserveMissing: boolean,
): number | undefined | null => {
  if (raw.trim() === '') return preserveMissing ? undefined : null;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 1 && value <= 2147483647 ? value : null;
};
