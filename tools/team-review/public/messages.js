const en = {
  room: 'Team review', snapshot: 'Review snapshot', participants: 'Here now', decisions: 'Review history',
  approve: 'Approve this revision', approving: 'Recording approval…', approved: 'Approved',
  changes: 'Changes requested', commented: 'Commented', dismissed: 'Dismissed', pending: 'Pending',
  reviewed: 'Reviewed', noDecisions: 'No decisions yet.', rejected: 'GitHub could not record this approval.',
  manage: 'Manage repository access', signout: 'Sign out', signin: 'Sign in with GitHub', retry: 'Try again',
  loading: 'Opening review…', login: 'Sign in to open this review', loginMessage: 'Use a GitHub account with access to this private repository.',
  denied: 'Review unavailable', deniedMessage: 'Check the link and your access to this repository.',
  changed: 'The review revision has changed', changedMessage: 'Open the link for the current revision.',
  offline: 'Unable to verify access', offlineMessage: 'Check your connection and try again.',
  logoutError: 'Sign-out could not be confirmed', logoutMessage: 'Reconnect and try signing out again.',
  self: '{user} (you)', view: 'Viewing the review', inspectLine: 'Inspecting {where} · line {line}',
  viewLine: 'Viewing {where} · line {line}', pull: 'Pull request #{number}',
};

const ko = {
  room: '팀 검수', snapshot: '공유 검수 결과', participants: '함께 보는 사람', decisions: '검수 결정 이력',
  approve: '이 판본 승인', approving: '승인을 기록하는 중…', approved: '승인',
  changes: '변경 요청', commented: '의견', dismissed: '결정 취소', pending: '대기',
  reviewed: '검토', noDecisions: '아직 기록된 결정이 없습니다.', rejected: 'GitHub에서 승인을 기록하지 못했습니다.',
  manage: '저장소 접근 권한 관리', signout: '로그아웃', signin: 'GitHub로 로그인', retry: '다시 시도',
  loading: '검수 결과를 여는 중…', login: '로그인하여 검수 결과를 확인하세요', loginMessage: '이 비공개 저장소에 접근할 수 있는 GitHub 계정을 사용하세요.',
  denied: '검수 결과를 열 수 없습니다', deniedMessage: '링크와 저장소 접근 권한을 확인하세요.',
  changed: '검수 대상 판본이 바뀌었습니다', changedMessage: '현재 판본에 해당하는 검수 링크를 열어 주세요.',
  offline: '접근 권한을 확인할 수 없습니다', offlineMessage: '연결을 확인한 후 다시 시도하세요.',
  logoutError: '로그아웃을 확인할 수 없습니다', logoutMessage: '연결한 후 로그아웃을 다시 시도하세요.',
  self: '{user} (나)', view: '검수 결과 열람 중', inspectLine: '{where} · {line}행 검토 중',
  viewLine: '{where} · {line}행 열람 중', pull: '풀 리퀘스트 #{number}',
};

const fr = {
  room: 'Revue en équipe', snapshot: 'Instantané de la revue', participants: 'Personnes présentes', decisions: 'Historique des avis',
  approve: 'Approuver cette version', approving: 'Enregistrement de l’approbation…', approved: 'Approuvé',
  changes: 'Modifications demandées', commented: 'Commenté', dismissed: 'Avis révoqué', pending: 'En attente',
  reviewed: 'Examiné', noDecisions: 'Aucune décision pour le moment.', rejected: 'GitHub n’a pas pu enregistrer cette approbation.',
  manage: 'Gérer les accès au dépôt', signout: 'Se déconnecter', signin: 'Se connecter avec GitHub', retry: 'Réessayer',
  loading: 'Ouverture de la revue…', login: 'Connectez-vous pour ouvrir cette revue', loginMessage: 'Utilisez un compte GitHub ayant accès à ce dépôt privé.',
  denied: 'Revue indisponible', deniedMessage: 'Vérifiez le lien et vos droits d’accès au dépôt.',
  changed: 'La version à examiner a changé', changedMessage: 'Ouvrez le lien de la version actuelle.',
  offline: 'Vérification de l’accès impossible', offlineMessage: 'Vérifiez votre connexion et réessayez.',
  logoutError: 'Déconnexion non confirmée', logoutMessage: 'Rétablissez la connexion et réessayez de vous déconnecter.',
  self: '{user} (vous)', view: 'Consulte la revue', inspectLine: 'Examine {where} · ligne {line}', viewLine: 'Consulte {where} · ligne {line}', pull: 'Demande de fusion nº {number}',
};
const de = {
  room: 'Team-Review', snapshot: 'Review-Stand', participants: 'Jetzt anwesend', decisions: 'Review-Verlauf',
  approve: 'Diese Version freigeben', approving: 'Freigabe wird gespeichert…', approved: 'Freigegeben',
  changes: 'Änderungen angefordert', commented: 'Kommentiert', dismissed: 'Zurückgezogen', pending: 'Ausstehend',
  reviewed: 'Geprüft', noDecisions: 'Noch keine Entscheidungen.', rejected: 'GitHub konnte die Freigabe nicht speichern.',
  manage: 'Repository-Zugriff verwalten', signout: 'Abmelden', signin: 'Mit GitHub anmelden', retry: 'Erneut versuchen',
  loading: 'Review wird geöffnet…', login: 'Zum Öffnen bitte anmelden', loginMessage: 'Verwenden Sie ein GitHub-Konto mit Zugriff auf dieses private Repository.',
  denied: 'Review nicht verfügbar', deniedMessage: 'Prüfen Sie den Link und Ihre Zugriffsrechte.',
  changed: 'Die Review-Version hat sich geändert', changedMessage: 'Öffnen Sie den Link zur aktuellen Version.',
  offline: 'Zugriff konnte nicht geprüft werden', offlineMessage: 'Prüfen Sie Ihre Verbindung und versuchen Sie es erneut.',
  logoutError: 'Abmeldung konnte nicht bestätigt werden', logoutMessage: 'Stellen Sie die Verbindung wieder her und melden Sie sich erneut ab.',
  self: '{user} (Sie)', view: 'Liest das Review', inspectLine: 'Prüft {where} · Zeile {line}', viewLine: 'Liest {where} · Zeile {line}', pull: 'Pull Request Nr. {number}',
};
const hi = {
  room: 'टीम समीक्षा', snapshot: 'समीक्षा की प्रति', participants: 'अभी मौजूद सदस्य', decisions: 'समीक्षा का इतिहास',
  approve: 'इस संस्करण को स्वीकृति दें', approving: 'स्वीकृति दर्ज हो रही है…', approved: 'स्वीकृत',
  changes: 'बदलाव माँगे गए', commented: 'टिप्पणी की गई', dismissed: 'निर्णय वापस लिया गया', pending: 'लंबित',
  reviewed: 'समीक्षित', noDecisions: 'अभी तक कोई निर्णय नहीं है।', rejected: 'GitHub स्वीकृति दर्ज नहीं कर पाया।',
  manage: 'रिपॉज़िटरी की पहुँच प्रबंधित करें', signout: 'साइन आउट करें', signin: 'GitHub से साइन इन करें', retry: 'फिर कोशिश करें',
  loading: 'समीक्षा खुल रही है…', login: 'समीक्षा खोलने के लिए साइन इन करें', loginMessage: 'ऐसे GitHub खाते का उपयोग करें जिसे इस निजी रिपॉज़िटरी की पहुँच हो।',
  denied: 'समीक्षा उपलब्ध नहीं है', deniedMessage: 'लिंक और रिपॉज़िटरी की पहुँच जाँचें।',
  changed: 'समीक्षा का संस्करण बदल गया है', changedMessage: 'मौजूदा संस्करण का लिंक खोलें।',
  offline: 'पहुँच की पुष्टि नहीं हो सकी', offlineMessage: 'कनेक्शन जाँचें और फिर कोशिश करें।',
  logoutError: 'साइन आउट की पुष्टि नहीं हो सकी', logoutMessage: 'दोबारा कनेक्ट करें और फिर साइन आउट करें।',
  self: '{user} (आप)', view: 'समीक्षा देख रहे हैं', inspectLine: '{where} की जाँच · पंक्ति {line}', viewLine: '{where} देख रहे हैं · पंक्ति {line}', pull: 'पुल अनुरोध #{number}',
};
const id = {
  room: 'Tinjauan tim', snapshot: 'Salinan tinjauan', participants: 'Sedang hadir', decisions: 'Riwayat tinjauan',
  approve: 'Setujui revisi ini', approving: 'Mencatat persetujuan…', approved: 'Disetujui',
  changes: 'Perubahan diminta', commented: 'Dikomentari', dismissed: 'Dibatalkan', pending: 'Menunggu',
  reviewed: 'Ditinjau', noDecisions: 'Belum ada keputusan.', rejected: 'GitHub tidak dapat mencatat persetujuan ini.',
  manage: 'Kelola akses repositori', signout: 'Keluar', signin: 'Masuk dengan GitHub', retry: 'Coba lagi',
  loading: 'Membuka tinjauan…', login: 'Masuk untuk membuka tinjauan', loginMessage: 'Gunakan akun GitHub yang memiliki akses ke repositori privat ini.',
  denied: 'Tinjauan tidak tersedia', deniedMessage: 'Periksa tautan dan akses Anda ke repositori.',
  changed: 'Revisi yang ditinjau telah berubah', changedMessage: 'Buka tautan untuk revisi terbaru.',
  offline: 'Akses tidak dapat diverifikasi', offlineMessage: 'Periksa koneksi Anda dan coba lagi.',
  logoutError: 'Proses keluar belum terkonfirmasi', logoutMessage: 'Hubungkan kembali dan coba keluar lagi.',
  self: '{user} (Anda)', view: 'Melihat tinjauan', inspectLine: 'Memeriksa {where} · baris {line}', viewLine: 'Melihat {where} · baris {line}', pull: 'Permintaan pull #{number}',
};
const it = {
  room: 'Revisione del team', snapshot: 'Istantanea della revisione', participants: 'Presenti ora', decisions: 'Cronologia delle revisioni',
  approve: 'Approva questa versione', approving: 'Registrazione in corso…', approved: 'Approvato',
  changes: 'Modifiche richieste', commented: 'Commentato', dismissed: 'Revocato', pending: 'In attesa',
  reviewed: 'Esaminato', noDecisions: 'Ancora nessuna decisione.', rejected: 'GitHub non ha registrato questa approvazione.',
  manage: 'Gestisci gli accessi al repository', signout: 'Esci', signin: 'Accedi con GitHub', retry: 'Riprova',
  loading: 'Apertura della revisione…', login: 'Accedi per aprire la revisione', loginMessage: 'Usa un account GitHub con accesso a questo repository privato.',
  denied: 'Revisione non disponibile', deniedMessage: 'Controlla il link e i tuoi permessi sul repository.',
  changed: 'La versione da esaminare è cambiata', changedMessage: 'Apri il link alla versione attuale.',
  offline: 'Impossibile verificare l’accesso', offlineMessage: 'Controlla la connessione e riprova.',
  logoutError: 'Disconnessione non confermata', logoutMessage: 'Riconnettiti e prova di nuovo a uscire.',
  self: '{user} (tu)', view: 'Visualizza la revisione', inspectLine: 'Esamina {where} · riga {line}', viewLine: 'Visualizza {where} · riga {line}', pull: 'Richiesta di pull n. {number}',
};
const ja = {
  room: 'チームレビュー', snapshot: 'レビューのスナップショット', participants: '現在の参加者', decisions: 'レビュー履歴',
  approve: 'この版を承認', approving: '承認を記録中…', approved: '承認済み',
  changes: '変更を依頼', commented: 'コメント済み', dismissed: '取り消し済み', pending: '保留中',
  reviewed: 'レビュー済み', noDecisions: 'まだ判断は記録されていません。', rejected: 'GitHub に承認を記録できませんでした。',
  manage: 'リポジトリのアクセスを管理', signout: 'ログアウト', signin: 'GitHub でログイン', retry: '再試行',
  loading: 'レビューを開いています…', login: 'ログインしてレビューを開く', loginMessage: 'この非公開リポジトリにアクセスできる GitHub アカウントを使用してください。',
  denied: 'レビューを開けません', deniedMessage: 'リンクとリポジトリのアクセス権を確認してください。',
  changed: 'レビュー対象の版が変わりました', changedMessage: '現在の版のリンクを開いてください。',
  offline: 'アクセス権を確認できません', offlineMessage: '接続を確認して再試行してください。',
  logoutError: 'ログアウトを確認できません', logoutMessage: '再接続してログアウトをやり直してください。',
  self: '{user}（あなた）', view: 'レビューを閲覧中', inspectLine: '{where}・{line} 行目を確認中', viewLine: '{where}・{line} 行目を閲覧中', pull: 'プルリクエスト #{number}',
};
const pt = {
  room: 'Revisão em equipe', snapshot: 'Registro da revisão', participants: 'Presentes agora', decisions: 'Histórico de revisões',
  approve: 'Aprovar esta versão', approving: 'Registrando a aprovação…', approved: 'Aprovado',
  changes: 'Alterações solicitadas', commented: 'Comentado', dismissed: 'Dispensado', pending: 'Pendente',
  reviewed: 'Revisado', noDecisions: 'Ainda não há decisões.', rejected: 'O GitHub não conseguiu registrar esta aprovação.',
  manage: 'Gerenciar acesso ao repositório', signout: 'Sair', signin: 'Entrar com o GitHub', retry: 'Tentar novamente',
  loading: 'Abrindo a revisão…', login: 'Entre para abrir a revisão', loginMessage: 'Use uma conta do GitHub com acesso a este repositório privado.',
  denied: 'Revisão indisponível', deniedMessage: 'Verifique o link e seu acesso ao repositório.',
  changed: 'A versão em revisão mudou', changedMessage: 'Abra o link da versão atual.',
  offline: 'Não foi possível verificar o acesso', offlineMessage: 'Verifique a conexão e tente novamente.',
  logoutError: 'Não foi possível confirmar a saída', logoutMessage: 'Reconecte-se e tente sair novamente.',
  self: '{user} (você)', view: 'Visualizando a revisão', inspectLine: 'Verificando {where} · linha {line}', viewLine: 'Visualizando {where} · linha {line}', pull: 'Solicitação de pull nº {number}',
};
const es = {
  room: 'Revisión en equipo', snapshot: 'Instantánea de la revisión', participants: 'Personas presentes', decisions: 'Historial de revisiones',
  approve: 'Aprobar esta versión', approving: 'Registrando la aprobación…', approved: 'Aprobado',
  changes: 'Cambios solicitados', commented: 'Comentado', dismissed: 'Descartado', pending: 'Pendiente',
  reviewed: 'Revisado', noDecisions: 'Todavía no hay decisiones.', rejected: 'GitHub no pudo registrar esta aprobación.',
  manage: 'Gestionar el acceso al repositorio', signout: 'Cerrar sesión', signin: 'Iniciar sesión con GitHub', retry: 'Reintentar',
  loading: 'Abriendo la revisión…', login: 'Inicia sesión para abrir la revisión', loginMessage: 'Usa una cuenta de GitHub con acceso a este repositorio privado.',
  denied: 'Revisión no disponible', deniedMessage: 'Comprueba el enlace y tus permisos en el repositorio.',
  changed: 'Ha cambiado la versión en revisión', changedMessage: 'Abre el enlace a la versión actual.',
  offline: 'No se ha podido verificar el acceso', offlineMessage: 'Comprueba tu conexión y vuelve a intentarlo.',
  logoutError: 'No se ha confirmado el cierre de sesión', logoutMessage: 'Conéctate de nuevo e intenta cerrar sesión.',
  self: '{user} (tú)', view: 'Consultando la revisión', inspectLine: 'Examinando {where} · línea {line}', viewLine: 'Consultando {where} · línea {line}', pull: 'Solicitud de incorporación n.º {number}',
};
const es419 = {
  ...es, manage: 'Administrar el acceso al repositorio', deniedMessage: 'Verifica el enlace y tus permisos en el repositorio.',
  offline: 'No se pudo verificar el acceso', logoutError: 'No se confirmó el cierre de sesión',
  pull: 'Solicitud de integración n.º {number}',
};
const zh = {
  room: '团队评审', snapshot: '评审快照', participants: '当前在线', decisions: '评审记录',
  approve: '批准此版本', approving: '正在记录批准结果…', approved: '已批准',
  changes: '已请求更改', commented: '已评论', dismissed: '已撤销', pending: '待定',
  reviewed: '已评审', noDecisions: '暂无评审决定。', rejected: 'GitHub 未能记录此次批准。',
  manage: '管理仓库访问权限', signout: '退出登录', signin: '使用 GitHub 登录', retry: '重试',
  loading: '正在打开评审…', login: '登录以打开评审', loginMessage: '请使用有权访问此私有仓库的 GitHub 账号。',
  denied: '无法打开评审', deniedMessage: '请检查链接和仓库访问权限。',
  changed: '评审版本已更改', changedMessage: '请打开当前版本的链接。',
  offline: '无法验证访问权限', offlineMessage: '请检查网络连接后重试。',
  logoutError: '无法确认是否已退出登录', logoutMessage: '请重新连接后再次退出登录。',
  self: '{user}（你）', view: '正在查看评审', inspectLine: '正在检查{where} · 第 {line} 行', viewLine: '正在查看{where} · 第 {line} 行', pull: '拉取请求 #{number}',
};

const messages = { en, ko, fr, de, hi, id, it, ja, 'pt-BR': pt, es, 'es-419': es419, 'zh-CN': zh };
function supported(tag) {
  const [language, region] = tag.split('-');
  if (messages[tag]) return tag;
  if (language === 'pt') return 'pt-BR';
  if (language === 'zh') return 'zh-CN';
  if (language === 'es' && region && region !== 'ES') return 'es-419';
  return messages[language] ? language : undefined;
}
export const locale = navigator.languages.map(supported).find(Boolean) || 'en';
export function t(key, values = {}) {
  return messages[locale][key].replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ''));
}
