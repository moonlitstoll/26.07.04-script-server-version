import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { registerOfflineShell, requestPersistentStorage } from './utils/offline'
import { initScriptStore } from './utils/scriptStore'
import { initTrashStore } from './utils/trashUtils'

// 인터넷 없이 열기: 화면 파일을 기기에 저장(운영 빌드만) + 저장된 영상·대본을 크롬이 지우지 않게 요청
registerOfflineShell()
requestPersistentStorage()

// 대본과 지운 문장 휴지통을 메모리에 올린 뒤에 화면을 그린다 — 앱 곳곳이 대본을 기다림 없이 읽는다(utils/scriptStore).
// 새 저장 칸을 못 열어도 예전 칸으로 열리므로 여기서 멈추지 않는다.
Promise.allSettled([initScriptStore(), initTrashStore()]).then(() => {
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
})
