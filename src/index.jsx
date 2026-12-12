import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './Investitaty.jsx'

// CR-17: the single entry point. Investitaty.jsx only exports <App/> and never mounts itself,
// so the app (auto-save, users polling, backup checks) runs exactly once.
ReactDOM.createRoot(document.getElementById('root')).render(<App />)
