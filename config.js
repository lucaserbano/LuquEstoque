// Configuracao do servidor de push.
//
// Enquanto estiver vazio, o app funciona normalmente e a secao de avisos
// aparece desativada. Depois de rodar o deploy em server/ (veja
// server/README.md), preencha os dois campos e publique de novo.
window.LUQUE_CONFIG = {
  // URL do Worker, sem barra no fim. Ex: 'https://luquestoque-push.SEU-USUARIO.workers.dev'
  pushEndpoint: '',

  // Chave VAPID publica gerada no deploy (string base64url).
  vapidPublicKey: '',

  // Opcional. Precisa bater com o APP_SECRET registrado no Worker.
  //
  // Atencao ao que isso NAO e: este arquivo e servido publicamente, entao
  // qualquer pessoa que abra o site consegue ler o segredo. Ele barra varredura
  // automatica e quem so descobriu a URL do Worker, nao alguem determinado que
  // visitou a pagina. Serve tambem para liberar a rota /run-now.
  appSecret: ''
};
