import React from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { webArchiveApi } from '../../web/api'
import './styles.css'

// Install the browser archiveApi before first render.
;(window as unknown as { archiveApi: typeof webArchiveApi }).archiveApi = webArchiveApi

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
