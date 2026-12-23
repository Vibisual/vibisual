// main 이 직접 띄우는 문구(네이티브 대화상자·OS 알림) — 렌더러를 안 거쳐 i18next 가 닿지 않는다.
// `chat/strings.ts`(§4 메신저 브리지)와 같은 방법: 파일이 자기 문자열을 들고, 언어는 서버 코어 `getUiLocale()`, 자리표시자는 `{이름}` 하나(`fmt`).

import { DEFAULT_UI_LOCALE, SUPPORTED_UI_LOCALES } from '@vibisual/shared';
import type { UiLocale } from '@vibisual/shared';

/** 키가 늘면 12개 로케일을 전부 채워야 타입이 통과한다(그게 목적이다). */
export interface MainStrings {
  // ─ 종료 확인 대화상자 (app.on('before-quit'))
  quitTitle: string;
  quitMessage: string;
  quitBtnCancel: string;
  quitBtnClose: string;
  /** `{count}` */
  quitSessions: string;
  /** `{count}` `{labels}` */
  quitSessionsWithLabels: string;
  /** `{count}` */
  quitBackgroundTasks: string;
  quitDetailNote: string;
  draftSaveTitle: string;
  draftSaveMessage: string;
  draftSaveRetry: string;

  // ─ CMD 터미널이 입력을 기다릴 때의 OS 알림
  /** `{label}` */
  cmdBlockedTitle: string;
  cmdBlockedBody: string;
  /** 턴 끝·주의 알림의 본문(제목은 세션 이름). 엔진이 한 줄을 실어 보냈으면 그것이 먼저다. */
  cmdTurnEndBody: string;
  cmdAttentionBody: string;
  cmdErrorBody: string;

  // ─ §4 OS 폴더 우클릭 메뉴 글자(탐색기·Finder·리눅스 파일 관리자)
  folderContextMenuLabel: string;

  crashTitle: string;
  crashMessage: string;
  crashReload: string;
  /** §9 「끝나지 않는 멈춤」 (D) — 폭주한 일 하나를 끊은 뒤. */
  hangStoppedTitle: string;
  hangStoppedMessage: string;
  hangStoppedOk: string;
  /** §9 「끝나지 않는 멈춤」 (F) — 응답하지 않는 창. */
  hungTitle: string;
  hungMessage: string;
  hungWait: string;
  backendBootTitle: string;
  backendBootMessage: string;
  backendBootRetry: string;
  backendBootQuit: string;
}

const en: MainStrings = {
  draftSaveTitle: "Drafts could not be saved",
  draftSaveMessage: "The app is still open to protect your work. Retry saving, or cancel to continue editing.",
  draftSaveRetry: "Retry saving",
  backendBootTitle: 'Vibisual could not start',
  backendBootMessage: 'Restart the app to try again. If the problem continues, check the diagnostic log.',
  backendBootRetry: 'Restart',
  backendBootQuit: 'Quit',
  crashTitle: "This window stopped unexpectedly",
  crashMessage: "Reload this window to continue. Running agents will keep working. Recent unsaved input may be lost.",
  crashReload: "Reload window",
  hangStoppedTitle: "A task was stopped",
  hangStoppedMessage: "Vibisual stopped responding because one task never finished, so that task was stopped. Your windows and agents are still running. Restart the app when convenient, because the stopped feature may not behave correctly.",
  hangStoppedOk: "OK",
  hungTitle: "This window is not responding",
  hungMessage: "You can keep waiting, or reload this window. Running agents will keep working. Recent unsaved input may be lost if you reload.",
  hungWait: "Keep waiting",
  quitTitle: 'Work is still running',
  quitMessage: 'Closing now will also stop the agents that are running.',
  quitBtnCancel: 'Cancel',
  quitBtnClose: 'Close',
  quitSessions: '{count} session(s) running',
  quitSessionsWithLabels: '{count} session(s) running: {labels}',
  quitBackgroundTasks: '{count} background task(s)',
  quitDetailNote: 'Conversations are kept and pick up on the next turn, but edits you have not committed will not come back.',
  cmdBlockedTitle: 'Vibisual — {label} is waiting for input',
  cmdBlockedBody: 'The CMD terminal is waiting for your response.',
  cmdTurnEndBody: 'The turn finished.',
  cmdAttentionBody: 'The session asked for your attention.',
  cmdErrorBody: 'The session stopped with an error.',
  folderContextMenuLabel: 'Open project in Vibisual',
};

const ko: MainStrings = {
  draftSaveTitle: "작업안을 저장하지 못했습니다",
  draftSaveMessage: "작업을 보호하기 위해 앱을 열어 두었습니다. 저장을 다시 시도하거나 취소하고 계속 편집할 수 있습니다.",
  draftSaveRetry: "저장 재시도",
  backendBootTitle: 'Vibisual을 시작할 수 없습니다',
  backendBootMessage: '앱을 다시 시작해 주세요. 문제가 계속되면 진단 로그를 확인해 주세요.',
  backendBootRetry: '다시 시작',
  backendBootQuit: '종료',
  crashTitle: "화면이 예기치 않게 중단되었습니다",
  crashMessage: "이 창을 다시 불러와 계속할 수 있습니다. 실행 중인 에이전트는 계속 작동합니다. 최근 저장되지 않은 입력은 사라질 수 있습니다.",
  crashReload: "창 다시 불러오기",
  hangStoppedTitle: "작업 하나를 중단했습니다",
  hangStoppedMessage: "끝나지 않는 작업 때문에 앱이 멈춰 그 작업만 중단했습니다. 창과 에이전트는 계속 실행 중입니다. 중단된 기능이 제대로 동작하지 않을 수 있으니, 편할 때 앱을 다시 시작해 주세요.",
  hangStoppedOk: "확인",
  hungTitle: "창이 응답하지 않습니다",
  hungMessage: "계속 기다리거나 이 창만 다시 불러올 수 있습니다. 실행 중인 에이전트는 계속 작업합니다. 다시 불러오면 방금 입력하고 저장하지 않은 내용은 사라질 수 있습니다.",
  hungWait: "계속 기다리기",
  quitTitle: '작업이 실행 중입니다',
  quitMessage: '지금 닫으면 실행 중인 에이전트가 함께 종료됩니다.',
  quitBtnCancel: '취소',
  quitBtnClose: '닫기',
  quitSessions: '세션 {count}개 실행 중',
  quitSessionsWithLabels: '세션 {count}개 실행 중: {labels}',
  quitBackgroundTasks: '백그라운드 작업 {count}개',
  quitDetailNote: '대화는 남아 다음 턴에 이어지지만, 커밋하지 않은 편집은 복구되지 않습니다.',
  cmdBlockedTitle: 'Vibisual — {label} 이(가) 입력을 기다립니다',
  cmdBlockedBody: 'CMD 터미널이 사용자 응답을 기다리는 중입니다.',
  cmdTurnEndBody: '턴이 끝났습니다.',
  cmdAttentionBody: '세션이 주의를 요청했습니다.',
  cmdErrorBody: '세션이 오류로 멈췄습니다.',
  folderContextMenuLabel: 'Open project in Vibisual',
};

const ja: MainStrings = {
  draftSaveTitle: "下書きを保存できませんでした",
  draftSaveMessage: "作業を保護するためアプリは開いたままです。保存を再試行するか、キャンセルして編集を続けてください。",
  draftSaveRetry: "保存を再試行",
  backendBootTitle: 'Vibisualを起動できませんでした',
  backendBootMessage: 'アプリを再起動してください。問題が続く場合は、診断ログを確認してください。',
  backendBootRetry: '再起動',
  backendBootQuit: '終了',
  crashTitle: "このウィンドウが予期せず停止しました",
  crashMessage: "ウィンドウを再読み込みして続行できます。実行中のエージェントは動作を続けます。直近の未保存の入力は失われる場合があります。",
  crashReload: "ウィンドウを再読み込み",
  hangStoppedTitle: "タスクを1つ中断しました",
  hangStoppedMessage: "終わらないタスクのためにアプリが停止したので、そのタスクだけを中断しました。ウィンドウとエージェントは動作を続けています。中断した機能が正しく動かないことがあるため、都合のよいときにアプリを再起動してください。",
  hangStoppedOk: "閉じる",
  hungTitle: "ウィンドウが応答していません",
  hungMessage: "このまま待つか、このウィンドウだけを再読み込みできます。実行中のエージェントは作業を続けます。再読み込みすると、保存されていない直前の入力が失われることがあります。",
  hungWait: "待つ",
  quitTitle: '作業が実行中です',
  quitMessage: '今閉じると、実行中のエージェントも一緒に終了します。',
  quitBtnCancel: 'キャンセル',
  quitBtnClose: '閉じる',
  quitSessions: 'セッション {count} 件が実行中',
  quitSessionsWithLabels: 'セッション {count} 件が実行中: {labels}',
  quitBackgroundTasks: 'バックグラウンド作業 {count} 件',
  quitDetailNote: '会話は残り次のターンで続きますが、コミットしていない編集は元に戻りません。',
  cmdBlockedTitle: 'Vibisual — {label} が入力を待っています',
  cmdBlockedBody: 'CMD ターミナルが応答を待っています。',
  cmdTurnEndBody: 'ターンが終了しました。',
  cmdAttentionBody: 'セッションが確認を求めています。',
  cmdErrorBody: 'セッションがエラーで停止しました。',
  folderContextMenuLabel: 'Vibisual でプロジェクトを開く',
};

const zhCN: MainStrings = {
  draftSaveTitle: "无法保存草稿",
  draftSaveMessage: "应用仍保持打开以保护您的工作。请重试保存，或取消并继续编辑。",
  draftSaveRetry: "重试保存",
  backendBootTitle: 'Vibisual 无法启动',
  backendBootMessage: '请重启应用后重试。如果问题仍然存在，请检查诊断日志。',
  backendBootRetry: '重启',
  backendBootQuit: '退出',
  crashTitle: "此窗口意外停止",
  crashMessage: "重新加载此窗口以继续。正在运行的智能体将继续工作。最近未保存的输入可能会丢失。",
  crashReload: "重新加载窗口",
  hangStoppedTitle: "已停止一项任务",
  hangStoppedMessage: "有一项任务一直没有结束，导致应用停止响应，因此仅停止了该任务。窗口和智能体仍在运行。被停止的功能可能无法正常工作，请在方便时重启应用。",
  hangStoppedOk: "知道了",
  hungTitle: "此窗口没有响应",
  hungMessage: "您可以继续等待，或仅重新加载此窗口。正在运行的智能体会继续工作。重新加载可能会丢失刚输入但未保存的内容。",
  hungWait: "继续等待",
  quitTitle: '任务仍在运行',
  quitMessage: '现在关闭会同时停止正在运行的智能体。',
  quitBtnCancel: '取消',
  quitBtnClose: '关闭',
  quitSessions: '{count} 个会话正在运行',
  quitSessionsWithLabels: '{count} 个会话正在运行：{labels}',
  quitBackgroundTasks: '{count} 个后台任务',
  quitDetailNote: '对话会保留并在下一轮继续，但尚未提交的修改无法恢复。',
  cmdBlockedTitle: 'Vibisual — {label} 正在等待输入',
  cmdBlockedBody: 'CMD 终端正在等待你的回应。',
  cmdTurnEndBody: '本轮已结束。',
  cmdAttentionBody: '会话请求你的关注。',
  cmdErrorBody: '会话因错误而停止。',
  folderContextMenuLabel: '在 Vibisual 中打开项目',
};

const es: MainStrings = {
  draftSaveTitle: "No se han podido guardar los borradores",
  draftSaveMessage: "La aplicación sigue abierta para proteger tu trabajo. Reintenta guardar o cancela para seguir editando.",
  draftSaveRetry: "Reintentar guardar",
  backendBootTitle: 'No se ha podido iniciar Vibisual',
  backendBootMessage: 'Reinicia la aplicación para volver a intentarlo. Si el problema persiste, consulta el registro de diagnóstico.',
  backendBootRetry: 'Reiniciar',
  backendBootQuit: 'Salir',
  crashTitle: "Esta ventana se ha detenido inesperadamente",
  crashMessage: "Vuelve a cargar esta ventana para continuar. Los agentes en ejecución seguirán trabajando. Las entradas recientes sin guardar podrían perderse.",
  crashReload: "Volver a cargar la ventana",
  hangStoppedTitle: "Se ha detenido una tarea",
  hangStoppedMessage: "Vibisual dejó de responder porque una tarea no terminaba, así que solo se ha detenido esa tarea. Las ventanas y los agentes siguen funcionando. Reinicia la aplicación cuando te venga bien, ya que la función detenida puede no comportarse correctamente.",
  hangStoppedOk: "Entendido",
  hungTitle: "Esta ventana no responde",
  hungMessage: "Puedes seguir esperando o volver a cargar solo esta ventana. Los agentes en ejecución seguirán trabajando. Al recargar, puede perderse el texto reciente sin guardar.",
  hungWait: "Seguir esperando",
  quitTitle: 'Hay trabajo en ejecución',
  quitMessage: 'Si cierras ahora, también se detendrán los agentes en ejecución.',
  quitBtnCancel: 'Cancelar',
  quitBtnClose: 'Cerrar',
  quitSessions: '{count} sesión(es) en ejecución',
  quitSessionsWithLabels: '{count} sesión(es) en ejecución: {labels}',
  quitBackgroundTasks: '{count} tarea(s) en segundo plano',
  quitDetailNote: 'Las conversaciones se conservan y continúan en el siguiente turno, pero las ediciones sin confirmar no se recuperarán.',
  cmdBlockedTitle: 'Vibisual — {label} está esperando entrada',
  cmdBlockedBody: 'La terminal CMD está esperando tu respuesta.',
  cmdTurnEndBody: 'El turno ha terminado.',
  cmdAttentionBody: 'La sesión pide tu atención.',
  cmdErrorBody: 'La sesión se detuvo por un error.',
  folderContextMenuLabel: 'Abrir proyecto en Vibisual',
};

const es419: MainStrings = {
  draftSaveTitle: "No se pudieron guardar los borradores",
  draftSaveMessage: "La aplicación sigue abierta para proteger tu trabajo. Vuelve a intentar guardar o cancela para seguir editando.",
  draftSaveRetry: "Volver a guardar",
  backendBootTitle: 'No se pudo iniciar Vibisual',
  backendBootMessage: 'Reinicia la aplicación para volver a intentarlo. Si el problema continúa, consulta el registro de diagnóstico.',
  backendBootRetry: 'Reiniciar',
  backendBootQuit: 'Salir',
  crashTitle: "Esta ventana se detuvo inesperadamente",
  crashMessage: "Vuelve a cargar esta ventana para continuar. Los agentes en ejecución seguirán trabajando. Las entradas recientes sin guardar podrían perderse.",
  crashReload: "Volver a cargar la ventana",
  hangStoppedTitle: "Se detuvo una tarea",
  hangStoppedMessage: "Vibisual dejó de responder porque una tarea no terminaba, así que solo se detuvo esa tarea. Las ventanas y los agentes siguen funcionando. Reinicia la aplicación cuando puedas, ya que la función detenida puede no comportarse correctamente.",
  hangStoppedOk: "Entendido",
  hungTitle: "Esta ventana no responde",
  hungMessage: "Puedes seguir esperando o volver a cargar solo esta ventana. Los agentes en ejecución seguirán trabajando. Al recargar, se puede perder el texto reciente sin guardar.",
  hungWait: "Seguir esperando",
  quitTitle: 'Hay trabajo en ejecución',
  quitMessage: 'Si cierras ahora, también se detendrán los agentes en ejecución.',
  quitBtnCancel: 'Cancelar',
  quitBtnClose: 'Cerrar',
  quitSessions: '{count} sesión(es) en ejecución',
  quitSessionsWithLabels: '{count} sesión(es) en ejecución: {labels}',
  quitBackgroundTasks: '{count} tarea(s) en segundo plano',
  quitDetailNote: 'Las conversaciones se conservan y continúan en el siguiente turno, pero las ediciones sin confirmar no se recuperarán.',
  cmdBlockedTitle: 'Vibisual — {label} está esperando entrada',
  cmdBlockedBody: 'La terminal CMD está esperando tu respuesta.',
  cmdTurnEndBody: 'El turno terminó.',
  cmdAttentionBody: 'La sesión pide tu atención.',
  cmdErrorBody: 'La sesión se detuvo por un error.',
  folderContextMenuLabel: 'Abrir proyecto en Vibisual',
};

const fr: MainStrings = {
  draftSaveTitle: "Impossible d’enregistrer les brouillons",
  draftSaveMessage: "L’application reste ouverte pour protéger votre travail. Réessayez l’enregistrement ou annulez pour continuer à modifier.",
  draftSaveRetry: "Réessayer",
  backendBootTitle: 'Vibisual n’a pas pu démarrer',
  backendBootMessage: 'Redémarrez l’application pour réessayer. Si le problème persiste, consultez le journal de diagnostic.',
  backendBootRetry: 'Redémarrer',
  backendBootQuit: 'Quitter',
  crashTitle: "Cette fenêtre s’est arrêtée de façon inattendue",
  crashMessage: "Rechargez cette fenêtre pour continuer. Les agents en cours continueront à travailler. Les saisies récentes non enregistrées risquent d’être perdues.",
  crashReload: "Recharger la fenêtre",
  hangStoppedTitle: "Une tâche a été arrêtée",
  hangStoppedMessage: "Vibisual ne répondait plus car une tâche ne se terminait pas ; seule cette tâche a été arrêtée. Les fenêtres et les agents continuent de fonctionner. Redémarrez l’application quand vous le pourrez, car la fonction arrêtée peut ne plus se comporter correctement.",
  hangStoppedOk: "D’accord",
  hungTitle: "Cette fenêtre ne répond pas",
  hungMessage: "Vous pouvez continuer à attendre ou recharger uniquement cette fenêtre. Les agents en cours continueront de travailler. Le rechargement peut faire perdre la saisie récente non enregistrée.",
  hungWait: "Continuer à attendre",
  quitTitle: 'Des tâches sont en cours',
  quitMessage: 'Fermer maintenant arrêtera aussi les agents en cours d’exécution.',
  quitBtnCancel: 'Annuler',
  quitBtnClose: 'Fermer',
  quitSessions: '{count} session(s) en cours',
  quitSessionsWithLabels: '{count} session(s) en cours : {labels}',
  quitBackgroundTasks: '{count} tâche(s) en arrière-plan',
  quitDetailNote: 'Les conversations sont conservées et reprennent au tour suivant, mais les modifications non validées ne seront pas récupérées.',
  cmdBlockedTitle: 'Vibisual — {label} attend une saisie',
  cmdBlockedBody: 'Le terminal CMD attend votre réponse.',
  cmdTurnEndBody: 'Le tour est terminé.',
  cmdAttentionBody: 'La session demande votre attention.',
  cmdErrorBody: 'La session s’est arrêtée sur une erreur.',
  folderContextMenuLabel: 'Ouvrir le projet dans Vibisual',
};

const de: MainStrings = {
  draftSaveTitle: "Entwürfe konnten nicht gespeichert werden",
  draftSaveMessage: "Die App bleibt geöffnet, um Ihre Arbeit zu schützen. Versuchen Sie erneut zu speichern oder brechen Sie ab, um weiterzuarbeiten.",
  draftSaveRetry: "Erneut speichern",
  backendBootTitle: 'Vibisual konnte nicht gestartet werden',
  backendBootMessage: 'Starten Sie die App erneut. Wenn das Problem weiterhin besteht, prüfen Sie das Diagnoseprotokoll.',
  backendBootRetry: 'Neu starten',
  backendBootQuit: 'Beenden',
  crashTitle: "Dieses Fenster wurde unerwartet beendet",
  crashMessage: "Laden Sie dieses Fenster neu, um fortzufahren. Laufende Agenten arbeiten weiter. Kürzlich eingegebene, nicht gespeicherte Inhalte können verloren gehen.",
  crashReload: "Fenster neu laden",
  hangStoppedTitle: "Eine Aufgabe wurde beendet",
  hangStoppedMessage: "Vibisual reagierte nicht mehr, weil eine Aufgabe nie fertig wurde. Nur diese Aufgabe wurde beendet. Fenster und Agenten laufen weiter. Starten Sie die App bei Gelegenheit neu, da die beendete Funktion möglicherweise nicht richtig arbeitet.",
  hangStoppedOk: "Verstanden",
  hungTitle: "Dieses Fenster reagiert nicht",
  hungMessage: "Sie können weiter warten oder nur dieses Fenster neu laden. Laufende Agenten arbeiten weiter. Beim Neuladen können kürzlich eingegebene, nicht gespeicherte Texte verloren gehen.",
  hungWait: "Weiter warten",
  quitTitle: 'Es laufen noch Aufgaben',
  quitMessage: 'Wenn Sie jetzt schließen, werden auch die laufenden Agenten beendet.',
  quitBtnCancel: 'Abbrechen',
  quitBtnClose: 'Schließen',
  quitSessions: '{count} Sitzung(en) aktiv',
  quitSessionsWithLabels: '{count} Sitzung(en) aktiv: {labels}',
  quitBackgroundTasks: '{count} Hintergrundaufgabe(n)',
  quitDetailNote: 'Unterhaltungen bleiben erhalten und werden im nächsten Zug fortgesetzt, aber nicht committete Änderungen kommen nicht zurück.',
  cmdBlockedTitle: 'Vibisual — {label} wartet auf Eingabe',
  cmdBlockedBody: 'Das CMD-Terminal wartet auf Ihre Antwort.',
  cmdTurnEndBody: 'Der Durchgang ist beendet.',
  cmdAttentionBody: 'Die Sitzung bittet um Ihre Aufmerksamkeit.',
  cmdErrorBody: 'Die Sitzung wurde mit einem Fehler beendet.',
  folderContextMenuLabel: 'Projekt in Vibisual öffnen',
};

const hi: MainStrings = {
  draftSaveTitle: "ड्राफ़्ट सहेजे नहीं जा सके",
  draftSaveMessage: "आपके काम को सुरक्षित रखने के लिए ऐप खुला है। फिर से सहेजें या संपादन जारी रखने के लिए रद्द करें।",
  draftSaveRetry: "फिर से सहेजें",
  backendBootTitle: 'Vibisual शुरू नहीं हो सका',
  backendBootMessage: 'दोबारा कोशिश करने के लिए ऐप फिर से शुरू करें। समस्या बनी रहे तो निदान लॉग देखें।',
  backendBootRetry: 'फिर से शुरू करें',
  backendBootQuit: 'बंद करें',
  crashTitle: "यह विंडो अचानक बंद हो गई",
  crashMessage: "जारी रखने के लिए इस विंडो को फिर से लोड करें। चल रहे एजेंट काम करते रहेंगे। हाल में लिखा गया बिना सहेजा इनपुट खो सकता है।",
  crashReload: "विंडो फिर से लोड करें",
  hangStoppedTitle: "एक कार्य रोक दिया गया",
  hangStoppedMessage: "एक कार्य कभी पूरा नहीं हो रहा था, इसलिए ऐप ने जवाब देना बंद कर दिया था। केवल वही कार्य रोका गया है। विंडो और एजेंट चल रहे हैं। रोकी गई सुविधा ठीक से काम न करे, इसलिए सुविधा होने पर ऐप को फिर से शुरू करें।",
  hangStoppedOk: "ठीक है",
  hungTitle: "यह विंडो जवाब नहीं दे रही है",
  hungMessage: "आप प्रतीक्षा कर सकते हैं या केवल इस विंडो को फिर से लोड कर सकते हैं। चल रहे एजेंट काम करते रहेंगे। फिर से लोड करने पर हाल का बिना सहेजा इनपुट खो सकता है।",
  hungWait: "प्रतीक्षा करें",
  quitTitle: 'काम अभी चल रहा है',
  quitMessage: 'अभी बंद करने पर चल रहे एजेंट भी रुक जाएंगे।',
  quitBtnCancel: 'रद्द करें',
  quitBtnClose: 'बंद करें',
  quitSessions: '{count} सत्र चल रहे हैं',
  quitSessionsWithLabels: '{count} सत्र चल रहे हैं: {labels}',
  quitBackgroundTasks: '{count} पृष्ठभूमि कार्य',
  quitDetailNote: 'बातचीत सुरक्षित रहती है और अगली बारी में जारी रहती है, लेकिन बिना कमिट किए बदलाव वापस नहीं आएंगे।',
  cmdBlockedTitle: 'Vibisual — {label} इनपुट का इंतज़ार कर रहा है',
  cmdBlockedBody: 'CMD टर्मिनल आपके उत्तर की प्रतीक्षा कर रहा है।',
  cmdTurnEndBody: 'टर्न पूरा हो गया।',
  cmdAttentionBody: 'सत्र आपका ध्यान चाहता है।',
  cmdErrorBody: 'सत्र त्रुटि के कारण रुक गया।',
  folderContextMenuLabel: 'Vibisual में प्रोजेक्ट खोलें',
};

const id: MainStrings = {
  draftSaveTitle: "Draf tidak dapat disimpan",
  draftSaveMessage: "Aplikasi tetap terbuka untuk melindungi pekerjaan Anda. Coba simpan lagi atau batalkan untuk melanjutkan penyuntingan.",
  draftSaveRetry: "Coba simpan lagi",
  backendBootTitle: 'Vibisual tidak dapat dimulai',
  backendBootMessage: 'Mulai ulang aplikasi untuk mencoba lagi. Jika masalah berlanjut, periksa log diagnostik.',
  backendBootRetry: 'Mulai ulang',
  backendBootQuit: 'Keluar',
  crashTitle: "Jendela ini berhenti secara tidak terduga",
  crashMessage: "Muat ulang jendela ini untuk melanjutkan. Agen yang sedang berjalan akan terus bekerja. Masukan terbaru yang belum disimpan mungkin hilang.",
  crashReload: "Muat ulang jendela",
  hangStoppedTitle: "Satu tugas dihentikan",
  hangStoppedMessage: "Vibisual tidak merespons karena ada tugas yang tidak kunjung selesai, jadi hanya tugas itu yang dihentikan. Jendela dan agen tetap berjalan. Mulai ulang aplikasi saat sempat, karena fitur yang dihentikan mungkin tidak bekerja dengan benar.",
  hangStoppedOk: "Oke",
  hungTitle: "Jendela ini tidak merespons",
  hungMessage: "Anda dapat terus menunggu atau memuat ulang jendela ini saja. Agen yang berjalan akan tetap bekerja. Memuat ulang dapat menghilangkan masukan terbaru yang belum disimpan.",
  hungWait: "Terus menunggu",
  quitTitle: 'Masih ada pekerjaan berjalan',
  quitMessage: 'Menutup sekarang juga akan menghentikan agen yang sedang berjalan.',
  quitBtnCancel: 'Batal',
  quitBtnClose: 'Tutup',
  quitSessions: '{count} sesi sedang berjalan',
  quitSessionsWithLabels: '{count} sesi sedang berjalan: {labels}',
  quitBackgroundTasks: '{count} tugas latar belakang',
  quitDetailNote: 'Percakapan tetap tersimpan dan dilanjutkan pada giliran berikutnya, tetapi suntingan yang belum di-commit tidak akan kembali.',
  cmdBlockedTitle: 'Vibisual — {label} menunggu masukan',
  cmdBlockedBody: 'Terminal CMD sedang menunggu jawaban Anda.',
  cmdTurnEndBody: 'Giliran selesai.',
  cmdAttentionBody: 'Sesi meminta perhatian Anda.',
  cmdErrorBody: 'Sesi berhenti karena galat.',
  folderContextMenuLabel: 'Buka proyek di Vibisual',
};

const it: MainStrings = {
  draftSaveTitle: "Impossibile salvare le bozze",
  draftSaveMessage: "L’app resta aperta per proteggere il tuo lavoro. Riprova a salvare o annulla per continuare a modificare.",
  draftSaveRetry: "Riprova a salvare",
  backendBootTitle: 'Impossibile avviare Vibisual',
  backendBootMessage: 'Riavvia l’app per riprovare. Se il problema persiste, controlla il registro diagnostico.',
  backendBootRetry: 'Riavvia',
  backendBootQuit: 'Esci',
  crashTitle: "Questa finestra si è interrotta in modo imprevisto",
  crashMessage: "Ricarica questa finestra per continuare. Gli agenti in esecuzione continueranno a lavorare. I dati inseriti di recente e non salvati potrebbero andare persi.",
  crashReload: "Ricarica finestra",
  hangStoppedTitle: "Un’attività è stata interrotta",
  hangStoppedMessage: "Vibisual non rispondeva perché un’attività non terminava mai, quindi è stata interrotta solo quella. Le finestre e gli agenti sono ancora in esecuzione. Riavvia l’app quando ti è comodo, perché la funzione interrotta potrebbe non comportarsi correttamente.",
  hangStoppedOk: "Ho capito",
  hungTitle: "Questa finestra non risponde",
  hungMessage: "Puoi continuare ad attendere o ricaricare solo questa finestra. Gli agenti in esecuzione continueranno a lavorare. Ricaricando potresti perdere il testo recente non salvato.",
  hungWait: "Continua ad attendere",
  quitTitle: 'Ci sono attività in corso',
  quitMessage: 'Chiudere ora fermerà anche gli agenti in esecuzione.',
  quitBtnCancel: 'Annulla',
  quitBtnClose: 'Chiudi',
  quitSessions: '{count} sessione/i in esecuzione',
  quitSessionsWithLabels: '{count} sessione/i in esecuzione: {labels}',
  quitBackgroundTasks: '{count} attività in background',
  quitDetailNote: 'Le conversazioni restano e riprendono al turno successivo, ma le modifiche non salvate con commit non torneranno.',
  cmdBlockedTitle: 'Vibisual — {label} è in attesa di input',
  cmdBlockedBody: 'Il terminale CMD è in attesa della tua risposta.',
  cmdTurnEndBody: 'Il turno è terminato.',
  cmdAttentionBody: 'La sessione richiede la tua attenzione.',
  cmdErrorBody: 'La sessione si è fermata per un errore.',
  folderContextMenuLabel: 'Apri progetto in Vibisual',
};

const ptBR: MainStrings = {
  draftSaveTitle: "Não foi possível salvar os rascunhos",
  draftSaveMessage: "O aplicativo continua aberto para proteger seu trabalho. Tente salvar novamente ou cancele para continuar editando.",
  draftSaveRetry: "Tentar salvar novamente",
  backendBootTitle: 'Não foi possível iniciar o Vibisual',
  backendBootMessage: 'Reinicie o aplicativo para tentar novamente. Se o problema continuar, verifique o log de diagnóstico.',
  backendBootRetry: 'Reiniciar',
  backendBootQuit: 'Sair',
  crashTitle: "Esta janela parou inesperadamente",
  crashMessage: "Recarregue esta janela para continuar. Os agentes em execução continuarão trabalhando. As entradas recentes não salvas podem ser perdidas.",
  crashReload: "Recarregar janela",
  hangStoppedTitle: "Uma tarefa foi interrompida",
  hangStoppedMessage: "O Vibisual parou de responder porque uma tarefa nunca terminava, então apenas essa tarefa foi interrompida. As janelas e os agentes continuam em execução. Reinicie o aplicativo quando puder, pois o recurso interrompido pode não funcionar corretamente.",
  hangStoppedOk: "Entendi",
  hungTitle: "Esta janela não está respondendo",
  hungMessage: "Você pode continuar esperando ou recarregar somente esta janela. Os agentes em execução continuarão trabalhando. Ao recarregar, o texto recente não salvo pode ser perdido.",
  hungWait: "Continuar esperando",
  quitTitle: 'Ainda há trabalho em execução',
  quitMessage: 'Fechar agora também encerrará os agentes em execução.',
  quitBtnCancel: 'Cancelar',
  quitBtnClose: 'Fechar',
  quitSessions: '{count} sessão(ões) em execução',
  quitSessionsWithLabels: '{count} sessão(ões) em execução: {labels}',
  quitBackgroundTasks: '{count} tarefa(s) em segundo plano',
  quitDetailNote: 'As conversas são mantidas e continuam no próximo turno, mas as edições sem commit não voltarão.',
  cmdBlockedTitle: 'Vibisual — {label} está aguardando entrada',
  cmdBlockedBody: 'O terminal CMD está aguardando sua resposta.',
  cmdTurnEndBody: 'O turno terminou.',
  cmdAttentionBody: 'A sessão pede sua atenção.',
  cmdErrorBody: 'A sessão parou com um erro.',
  folderContextMenuLabel: 'Abrir projeto no Vibisual',
};

const TABLE: Record<UiLocale, MainStrings> = {
  en, ko, ja, 'zh-CN': zhCN, es, 'es-419': es419, fr, de, hi, id, it, 'pt-BR': ptBR,
};

/** 그 언어의 문자열 한 벌. 모르는 값이면(서버 코어가 아직 안 떴을 때 포함) `en` — 침묵보다 영어가 낫다. */
export function mainStrings(locale: string | null | undefined): MainStrings {
  if (locale && (SUPPORTED_UI_LOCALES as readonly string[]).includes(locale)) {
    return TABLE[locale as UiLocale];
  }
  return TABLE[DEFAULT_UI_LOCALE];
}

/** `{이름}` 자리표시자를 채운다. 값이 없는 자리표시자는 그대로 둔다 — 남아 있어야 어느 키가 빠졌는지 화면에서 보인다. */
export function fmt(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => {
    const v = vars[key];
    return v === undefined ? whole : String(v);
  });
}
