// The phone's notifications on the paired computer. Forwarding runs only while all three hold: the person
// turned on notification access for HiveDesk on the phone, the computer allows "Show its notifications here"
// for this phone (the phone.alerts grant), and the link is connected. An answer typed on the computer goes back
// through the notification's own reply action; Dismiss there clears it here too.
// N is native.js (alertsAccess, forwardAlerts, replyAlert, dismissAlert); tested with fakes in test/android/pad.test.js.

export function createAlertForward({ link, N }) {
  let on = false;
  let busy = null;
  const send = (n) => {
    if (!n || typeof n.key !== 'string') return;
    link.alert(n, n.kind === 'remove');
  };
  link.on('alert.reply', (b) => { if (on && b?.key && b.text) N.replyAlert(b.key, b.text); });
  link.on('alert.dismiss', (b) => { if (on && b?.key) N.dismissAlert(b.key); });

  /** Turns forwarding on or off to match the link, the grant and the phone permission. */
  async function sync() {
    if (busy) return busy;
    busy = (async () => {
      const want = link.state === 'on' && link.grants.includes('phone.alerts') && (await N.alertsAccess()).granted === true;
      if (want !== on) {
        on = want;
        await N.forwardAlerts(want, want ? send : null);
      }
      return on;
    })().finally(() => { busy = null; });
    return busy;
  }

  return { sync, get on() { return on; } };
}
