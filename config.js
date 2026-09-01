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
  // Sem ele, qualquer um que descubra a URL do Worker pode gravar dados nele.
  appSecret: ''
};
