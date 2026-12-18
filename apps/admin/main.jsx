import React from 'react';
import {createRoot} from 'react-dom/client';
import App from '@local-wms/shared/desktop';
createRoot(document.getElementById('root')).render(<App mode="admin"/>);
