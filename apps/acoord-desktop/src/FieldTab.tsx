import { useEffect, useRef, type JSX } from 'react';
import type { FieldInput } from 'acoord-core/io/fileSession.js';
import { mountField } from './volumeWindow.js';

/** Keep an inactive tab's camera, controls and worker alive until the tab closes. */
export function FieldTab({
  id,
  inputs,
  active,
  close,
}: {
  id: string;
  inputs: FieldInput[];
  active: boolean;
  close(): void;
}): JSX.Element {
  const host = useRef<HTMLDivElement>(null);
  const onClose = useRef(close);
  onClose.current = close;
  useEffect(() => {
    return host.current ? mountField(host.current, () => onClose.current(), inputs) : undefined;
  }, [inputs]);
  return <div id={'field-' + id} ref={host} hidden={!active} style={{ height: '100%', minHeight: 0 }} />;
}
