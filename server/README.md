# Servidor de avisos (Cloudflare Worker)

Um PWA estático não consegue disparar notificação sozinho com o app fechado —
isso exige um servidor. Este Worker guarda uma fotografia do seu estoque e, todo
dia de manhã, recalcula quantos dias faltam e manda um push quando alguma
medicação entra no prazo de aviso.

O app funciona normalmente sem isto. Enquanto o `config.js` estiver vazio, a
seção de avisos aparece desativada e nada mais muda.

## Como funciona

1. Você ativa os avisos em **Preferências → Ativar avisos**.
2. O app manda ao Worker a inscrição de push e a lista `{nome, estoque, dose}`,
   junto da data daquela fotografia (`asOf`).
3. Todo dia às 9h (São Paulo), o cron reprojeta o estoque a partir de `asOf` —
   por isso o aviso continua certo mesmo se você ficar dias sem abrir o app.
4. Havendo algo urgente, chega uma notificação já com o que aproveitar na
   mesma ida à farmácia.

## Antes de começar

- Conta na Cloudflare (o plano gratuito cobre isto de sobra).
- Node 18 ou mais novo.
- **Importante para iPhone:** push só funciona com o app aberto pelo ícone da
  tela de início, no iOS 16.4 ou mais novo. Como o `manifest.json` estava
  quebrado até agora, remova e adicione o app de novo na tela de início depois
  de publicar — senão o iOS não habilita as notificações.

## Passo a passo

Rode tudo de dentro da pasta `server/`.

```sh
cd server
npm install
```

### 1. Entrar na Cloudflare

```sh
npx wrangler login
```

### 2. Criar o espaço de armazenamento

```sh
npx wrangler kv namespace create LUQUE_SUBS
```

Copie o `id` devolvido para o campo `id` em `wrangler.toml`.

### 3. Gerar as chaves VAPID

```sh
npm run vapid
```

Guarde as duas chaves. Se já existe um `.vapid.local.json` nesta pasta, as
chaves já foram geradas — use as de lá e pule este passo.

### 4. Registrar os segredos

> **O que vai no comando é o NOME do segredo, escrito exatamente como está
> abaixo — nunca o valor.** O `wrangler` abre um prompt depois de cada linha; é
> nele que você cola o valor. Digitar o valor direto no comando cria um segredo
> com nome errado e deixa a chave gravada no histórico do terminal.

Rode as três linhas, uma de cada vez, e cole o valor pedido quando o prompt
aparecer:

```sh
npx wrangler secret put VAPID_PUBLIC_KEY
npx wrangler secret put VAPID_PRIVATE_KEY
npx wrangler secret put APP_SECRET
```

| Nome | Valor a colar no prompt |
|---|---|
| `VAPID_PUBLIC_KEY` | campo `publicKey` de `.vapid.local.json` |
| `VAPID_PRIVATE_KEY` | campo `privateKey` de `.vapid.local.json` |
| `APP_SECRET` | uma senha nova, criada só para isto |

O `APP_SECRET` é uma **chave de administração**: ele libera a rota `/run-now` e
nunca sai da sua máquina e do Worker. O app não o envia, e ele não aparece no
`config.js`. Ainda assim, não reaproveite uma senha sua — gere uma aleatória:

```sh
openssl rand -base64 24
```

Conferir o que ficou registrado (mostra só os nomes, nunca os valores):

```sh
npx wrangler secret list
```

Devem aparecer exatamente esses três nomes. Se aparecer qualquer outro, apague:

```sh
npx wrangler secret delete NOME_ERRADO
```

### O que exige segredo, e o que não exige

`/subscribe` e `/unsubscribe` **não** exigem segredo, de propósito. Se
exigissem, o app teria que carregar o segredo no `config.js` — arquivo público
— e aí qualquer visitante poderia chamar `/run-now` e encher o seu celular de
notificação. O que protege essas duas rotas é a validação estrita do corpo, o
`ALLOWED_ORIGIN` fixo no seu domínio e o teto de 50 medicações por registro.

O pior caso é alguém gravar registros inúteis no seu KV. Nenhum push chega ao
aparelho de ninguém por causa disso: um push só é entregue a quem tem uma
inscrição válida, criada pelo próprio aparelho.

`/run-now` exige o `APP_SECRET`, que só existe no Worker e na sua máquina.

### 5. Publicar

```sh
npm run deploy
```

Anote a URL (algo como `https://luquestoque-push.SEU-USUARIO.workers.dev`).

### 6. Ligar o app ao Worker

Edite o `config.js` **na raiz do projeto**:

```js
window.LUQUE_CONFIG = {
  pushEndpoint: 'https://luquestoque-push.SEU-USUARIO.workers.dev',
  vapidPublicKey: 'a chave pública do passo 3'
};
```

Nada de segredo aqui: o arquivo é público.

Publique o site, reinstale o app na tela de início e ative os avisos em
**Preferências**.

## Testar sem esperar o dia seguinte

Com `APP_SECRET` configurado:

```sh
curl -X POST https://SEU-WORKER.workers.dev/run-now \
     -H "X-App-Secret: SEU_SEGREDO"
```

A resposta diz quantas inscrições foram verificadas, quantas receberam aviso
(`sent`) e quantas estavam tranquilas (`quiet`). Para forçar um envio, edite uma
medicação no app deixando um estoque baixo, espere a sincronia e rode de novo.

Localmente:

```sh
npm run dev
curl "http://localhost:8787/__scheduled"
```

Para acompanhar os envios reais:

```sh
npm run logs
```

## Sobre os seus dados

Os nomes das medicações ficam guardados no KV da **sua** conta Cloudflare. É
informação de saúde saindo do aparelho — sem os nomes, porém, a notificação
viraria só "algo está acabando", que não ajuda muito. O Worker guarda apenas
nome, estoque e dose; não guarda histórico nem nada mais.

Para apagar tudo: desative os avisos no app (isso remove o registro) ou

```sh
npx wrangler kv key list --binding LUQUE_SUBS
npx wrangler kv key delete --binding LUQUE_SUBS "sub:SEU_DEVICE_ID"
```

## Sobre a criptografia

O Worker **não tem dependência de runtime**: a criptografia do Web Push é
implementada em `src/webpush.js`, com WebCrypto puro.

Foi preciso escrever à mão. As duas bibliotecas que rodam em Cloudflare Worker
(`webpush-webcrypto` e `@block65/webcrypto-web-push`) implementam apenas o
`aesgcm` de um rascunho antigo, que ficou de fora do padrão. O serviço de push
da Apple — o que atende Safari e iPhone — só entende `aes128gcm`, do RFC 8291.
Usar aquelas bibliotecas faria todo push para iPhone falhar.

A implementação é verificada contra o vetor de teste oficial da seção 5 do
RFC 8291: `npm test` confere que o corpo cifrado sai **byte a byte** igual ao
publicado no RFC, e que o JWT do VAPID (RFC 8292) é assinado e validado.

## Rotas

| Rota | Método | O que faz |
|---|---|---|
| `/health` | GET | Responde se o Worker está no ar |
| `/subscribe` | POST | Grava/atualiza a inscrição e a fotografia do estoque |
| `/unsubscribe` | POST | Remove a inscrição |
| `/run-now` | POST | Roda a verificação diária na hora (exige `APP_SECRET`) |

Inscrições que o serviço de push rejeitar com 404 ou 410 — app desinstalado,
permissão revogada — são removidas sozinhas na verificação seguinte.
