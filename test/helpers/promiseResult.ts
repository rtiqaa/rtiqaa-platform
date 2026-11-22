// Invoke immediately; preserve rejection for synchronous throws and adopt thenables.
export const promiseResult = <T>(operation: () => T | PromiseLike<T>): Promise<T> => {
  try {
    return Promise.resolve(operation());
  } catch (error) {
    return Promise.reject(error);
  }
};
