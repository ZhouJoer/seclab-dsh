/** Root-scoped PDF reader for immutable resources without a conversation. @module */
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ZoomViewport } from '../zoom/ZoomViewport.tsx'
import type { PdfPosition, PdfView } from './store.ts'
import type { ZoomPreference } from '../zoom/types.ts'
import { loadPdf } from './load.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotFactoryMap {
    /** Complete immutable PDF bytes; the occurrence owns rendering and zoom state. */
    'document.pdf': { scope: 'root'; props: { data: Uint8Array; identity: string }; locale: 'sidebarPdf' }
  }
}

const Content = lazy(() => loadPdf().then(module => ({ default: module.PdfContent })))

/** Framework-derived inputs for the Session-independent PDF Factory. */
export type PdfViewportProps = FactoryComponentPropsOf<'document.pdf'>

/** Render a document revision independently of the current conversation.
 * @param props - Framework locale and complete PDF bytes.
 * @returns Lazily loaded PDF pages and zoom controls. */
export function PdfViewport(props: PdfViewportProps) {
  return <Reader key={props.identity} {...props} />
}

function Reader(props: FactoryComponentPropsOf<'document.pdf'>) {
  const data = useMemo(() => new Uint8Array(props.data), [props.data])
  const [lifetime] = useState(() => new AbortController())
  const [view, setView] = useState<PdfView>({ position: { page: 1 } })
  const onPosition = useCallback((position: PdfPosition) => {
    setView(previous => ({ ...previous, position }))
  }, [])
  const onZoom = useCallback((zoom: ZoomPreference) => { setView(previous => ({ ...previous, zoom })) }, [])
  useEffect(() => () => { lifetime.abort() }, [lifetime])
  const loading = <p role="status">{props.t('loading')}</p>
  return <Suspense fallback={loading}><Content data={data} signal={lifetime.signal} view={view}
    onPosition={onPosition} onZoom={onZoom} ZoomViewport={ZoomViewport} t={props.t} loading={loading} /></Suspense>
}
