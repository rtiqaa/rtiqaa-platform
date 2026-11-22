// The hook reports refresh errors separately. Never tell the user that a
// committed write failed solely because reloading the view failed.
export async function refreshAfterAcademicWrite(refresh: () => Promise<void>): Promise<boolean> {
  try {
    await refresh();
    return true;
  } catch {
    return false;
  }
}
