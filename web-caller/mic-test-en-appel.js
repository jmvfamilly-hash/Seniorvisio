/**
 * Diagnostic JETABLE — pas une fonction de l'app, à supprimer une fois le
 * test fait (voir mic-test.html, même esprit, mais ici DANS la page d'appel
 * réelle pour qu'un appel WebRTC soit véritablement en cours pendant le
 * test).
 *
 * ═══ POURQUOI CE TEST-LÀ SPÉCIFIQUEMENT ═══
 *
 * AssemblyAiRealtimeTranscriber.kt documente qu'une tentative précédente de
 * transcription côté navigateur a été abandonnée parce que, sur Android/
 * Chrome, le micro était "accaparé par l'appel WebRTC lui-même" — silence
 * côté reconnaissance pendant qu'un appel tournait. Le test de mic-test.html
 * (deux flux getUserMedia sur une page SANS appel réel) ne peut pas
 * reproduire cette situation : il faut un vrai appel WebRTC actif, avec son
 * flux audio réellement envoyé, pour savoir si un second flux dédié reçoit
 * encore du son ou si l'appel en cours le prive de micro comme avant.
 *
 * N'apparaît que sur l'URL ...?microTest=1 — invisible pour Jean comme pour
 * un proche ordinaire.
 */
(function () {
  if (!new URLSearchParams(location.search).has("microTest")) return;

  const bouton = document.createElement("button");
  bouton.textContent = "🧪 Tester 2e micro (appel réel)";
  bouton.style.cssText =
    "position:fixed;bottom:12px;right:12px;z-index:99999;padding:10px 14px;" +
    "background:#e67e22;color:#fff;border:none;border-radius:8px;font-size:14px;";
  document.body.appendChild(bouton);

  const panneau = document.createElement("div");
  panneau.style.cssText =
    "position:fixed;bottom:60px;right:12px;left:12px;z-index:99999;" +
    "max-height:60vh;overflow:auto;background:#111;color:#0f0;font:12px monospace;" +
    "padding:10px;border-radius:8px;white-space:pre-wrap;display:none;";
  document.body.appendChild(panneau);

  function écrire(texte) {
    panneau.style.display = "block";
    panneau.textContent += texte + "\n";
  }

  bouton.addEventListener("click", async () => {
    panneau.textContent = "";
    const pisteAppel =
      engine._localStream && engine._localStream.getAudioTracks()[0];

    if (!pisteAppel || pisteAppel.readyState !== "live") {
      écrire("⚠️ Aucun appel actif avec micro en cours (engine._localStream vide ou piste coupée). Lancez d'abord un vrai appel vers la tablette, puis appuyez de nouveau.");
      return;
    }
    écrire("✅ Appel en cours détecté — piste audio de l'appel : readyState=" + pisteAppel.readyState + ", muted=" + pisteAppel.muted);
    écrire("Ouverture du second flux dédié (echoCancellation/noiseSuppression/autoGainControl désactivés)…");

    let streamB;
    try {
      streamB = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch (e) {
      écrire("❌ ÉCHEC à l'ouverture du second flux : " + e + "\nC'est exactement le symptôme historique (micro accaparé par l'appel).");
      return;
    }

    const réglages = streamB.getAudioTracks()[0].getSettings();
    écrire("✅ Second flux ouvert. Réglages obtenus : " + JSON.stringify(réglages));

    écrire("La piste de l'appel est-elle toujours vivante après l'ouverture du second flux ? readyState=" + pisteAppel.readyState + ", muted=" + pisteAppel.muted);

    écrire("Parlez pendant 3 secondes pour vérifier que le second flux reçoit du son RÉEL (et pas du silence, ce qui serait le signe du micro accaparé)…");
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const source = ctx.createMediaStreamSource(streamB);
      const processeur = ctx.createScriptProcessor(2048, 1, 1);
      let blocs = 0;
      let sonDétecté = false;
      let niveauMax = 0;
      processeur.onaudioprocess = (évt) => {
        blocs++;
        const data = évt.inputBuffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) {
          const v = Math.abs(data[i]);
          if (v > niveauMax) niveauMax = v;
          if (v > 0.001) sonDétecté = true;
        }
      };
      source.connect(processeur);
      processeur.connect(ctx.destination);
      await new Promise((r) => setTimeout(r, 3000));
      processeur.disconnect();
      source.disconnect();
      await ctx.close();
      écrire(
        (sonDétecté ? "✅ SON RÉEL détecté sur le second flux" : "❌ SILENCE sur le second flux (micro accaparé par l'appel, comme l'ancien échec)") +
          ` — ${blocs} blocs reçus, niveau max ${niveauMax.toFixed(4)}.`,
      );
    } catch (e) {
      écrire("❌ Lecture du son brut : échec — " + e);
    }

    écrire("État final de la piste d'appel : readyState=" + pisteAppel.readyState + ", muted=" + pisteAppel.muted + " (doit rester identique à l'état de départ — sinon le second flux a perturbé l'appel lui-même).");

    streamB.getTracks().forEach((t) => t.stop());
  });
})();
