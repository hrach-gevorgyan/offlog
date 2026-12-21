// Entry of quickadd.html, Quick Add's small window on Windows.
import { mount } from 'svelte'
import './app.css'
import QuickAddWindow from './lib/desktop/QuickAddWindow.svelte'
import { readDeviceRegion } from './lib/deviceRegion'

await readDeviceRegion();

export default mount(QuickAddWindow, { target: document.getElementById('app')! })
