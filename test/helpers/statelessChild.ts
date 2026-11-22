import type React from 'react';

// The existing page hosts schedule the parent's hooks themselves. Expand only
// explicitly named, hook-free production children to reach their real controls;
// leave hook-owning components (for example Modal) to their existing host path.
export const statelessChild = <Props>(
  element: React.ReactElement<Props>,
  componentNames: readonly string[],
): React.ReactNode => {
  if (typeof element.type === 'function' && componentNames.includes(element.type.name)) {
    return (element.type as (props: Props) => React.ReactNode)(element.props);
  }
  return (element.props as { children?: React.ReactNode }).children;
};
