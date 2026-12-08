# POC · Transcrição de áudio em português

Uma tela simples para comparar, com o mesmo arquivo, a transcrição de áudio em português de três serviços:

| Serviço | Modelo padrão |
|---|---|
| OpenAI | `gpt-transcribe` |
| Groq | `whisper-large-v3-turbo` |
| Google Gemini | `gemini-3.5-transcribe` |

Você envia ou grava um áudio, clica no botão de cada serviço e vê lado a lado o texto, o tempo de resposta, o custo estimado e, se informar o texto correto, a taxa de erro (WER).

Não precisa testar os três: basta a chave de um serviço para usar a tela. Os que ficarem sem chave aparecem desabilitados.

## Como rodar

Precisa só do [Node.js](https://nodejs.org) 20 ou mais novo. Não há dependências para instalar.

```bash
git clone https://github.com/BrenoAntonuci/poc-transcricao-audio.git
cd poc-transcricao-audio
cp .env.example .env
```

No Windows (PowerShell), troque o `cp` por `Copy-Item .env.example .env`.

Abra o `.env` e cole as chaves dos serviços que quiser testar:

```env
OPENAI_API_KEY=sk-...
GROQ_API_KEY=gsk_...
GEMINI_API_KEY=...
```

Depois:

```bash
npm start
```

Abra <http://localhost:3005>. Se mudar o `.env`, reinicie o servidor.

Opcionalmente, o `.env` aceita `PORT` e os nomes dos modelos (`OPENAI_TRANSCRIBE_MODEL`, `GROQ_TRANSCRIBE_MODEL`, `GEMINI_TRANSCRIBE_MODEL`), para testar outro modelo do mesmo serviço.

## Onde conseguir as chaves

| Serviço | Onde criar a chave | Plano grátis? |
|---|---|---|
| OpenAI | <https://platform.openai.com/api-keys> | Não. Precisa adicionar créditos (pré-pago) antes de usar. |
| Groq | <https://console.groq.com/keys> | Sim, sem cartão, com limite de uso. |
| Gemini | <https://aistudio.google.com/apikey> | Sim, com limite de uso. |

## Quanto custa

Cada serviço cobra pela **duração do áudio**, não pelo tamanho do arquivo. Preços de dezembro de 2026, em dólar; confira sempre a página oficial antes de usar em volume, porque mudam com frequência.

| Serviço | Preço | Detalhes |
|---|---|---|
| OpenAI `gpt-transcribe` | US$ 0,0045 por minuto | Sem plano grátis. [Preços](https://openai.com/api/pricing/) |
| Groq `whisper-large-v3-turbo` | US$ 0,04 por hora (~US$ 0,0007 por minuto) | Cobra no mínimo 10 s por áudio. Plano grátis com limite de áudios por minuto e por dia. [Preços](https://groq.com/pricing) · [Limites](https://console.groq.com/docs/rate-limits) |
| Gemini `gemini-3.5-transcribe` | ~US$ 0,005 por minuto | Cobrado por tokens (US$ 2 por milhão de entrada, US$ 12 por milhão de saída); o valor por minuto é uma estimativa. Plano grátis com limite. [Preços](https://ai.google.dev/gemini-api/docs/pricing) |

### Exemplos

| Cenário | OpenAI | Groq | Gemini |
|---|---|---|---|
| 1 áudio de 1 minuto | US$ 0,0045 | US$ 0,0007 | ~US$ 0,005 |
| Bateria de teste: 20 áudios de 1 minuto | US$ 0,09 | US$ 0,013 | ~US$ 0,10 |
| 100 áudios curtos de 5 s (Groq cobra 10 s cada) | US$ 0,04 | US$ 0,011 | ~US$ 0,04 |
| 1.000 horas por mês (uso em produção) | US$ 270 | US$ 40 | ~US$ 300 |

Ou seja: **testar a POC inteira, com os três serviços, custa alguns centavos de dólar**, e com Groq e Gemini dá para testar sem gastar nada dentro do plano grátis.

O custo que aparece na tela é uma estimativa calculada pela duração do áudio, em dólar e convertido para real. A conversão usa uma cotação fixa (R$ 5,70, de dezembro de 2026), na constante `USD_TO_BRL` do [public/app.js](public/app.js); ajuste-a se o dólar mudar. O valor real vem no painel de cobrança de cada serviço, e o cartão ainda pode cobrar IOF e a cotação do dia.

### Como evitar surpresas na conta

- **OpenAI:** use créditos pré-pagos e deixe a recarga automática desligada; assim o gasto nunca passa do que você colocou.
- **Gemini:** enquanto não ativar o faturamento no Google Cloud, você fica no plano grátis e não é cobrado. Se ativar, crie um alerta de orçamento no Google Cloud.
- **Groq:** no plano grátis não há cobrança; ao passar do limite, o serviço devolve erro em vez de cobrar.

## Segurança das chaves

- As chaves ficam só no seu `.env`, que está no `.gitignore` e nunca vai para o Git. O repositório só tem o `.env.example`, com os campos vazios.
- O navegador nunca recebe as chaves: a tela chama o servidor local, e é ele que chama cada serviço.
- O servidor escuta só em `127.0.0.1`, ou seja, só o seu computador acessa. **Não publique esta POC na internet como está**: qualquer pessoa que abrisse a página gastaria os seus créditos.
- Se uma chave vazar (commit, print, mensagem), apague-a no painel do serviço e crie outra. Remover o arquivo do Git não basta, porque a chave continua no histórico.

## Cuidado com os dados

- **No plano grátis do Gemini, o Google pode usar o conteúdo enviado para melhorar os produtos dele.** No plano pago, não. Use apenas áudios de teste, sem dados de clientes.
- Os três serviços recebem o áudio enviado. Não use áudios com dados pessoais de terceiros sem autorização.
- Arquivos de áudio e a pasta `audios/` estão no `.gitignore`, para você guardar seus testes localmente sem risco de subir por engano.

## Como fazer uma comparação justa

1. Grave uns 20 áudios variados, de preferência pelo próprio WhatsApp, que gera arquivos `.ogg`/`.opus`:
   - curtos ("ok, pode mandar") e longos (1 a 3 minutos);
   - com números, valores, datas, telefones e nomes próprios;
   - com barulho de fundo, fala rápida e sotaques diferentes;
   - um áudio sem fala, para ver se algum serviço inventa texto.
2. Para cada áudio, escreva no campo **Texto de referência** exatamente o que foi dito.
3. Rode os três serviços e anote a taxa de erro e os erros que mudam o sentido (valores, nomes, "não").

**Sobre a taxa de erro:** ela compara palavra por palavra, ignorando maiúsculas e pontuação. Escrever "mil e duzentos" na referência quando o serviço devolve "1.200" conta como erro. Escreva a referência do jeito que o serviço costuma escrever (números em algarismos).

## Limites

- Arquivos de até 25 MB.
- Formatos: ogg, opus, mp3, m4a, wav, webm e flac.
- O plano grátis da Groq e o do Gemini limitam a quantidade de áudios por minuto e por dia. Ao passar do limite, o serviço devolve erro, que aparece na tela.
- A gravação pelo microfone só funciona em `localhost` (ou HTTPS), por regra do navegador.

## Estrutura

```
server.mjs         servidor local (Node puro): serve a tela e chama os três serviços
public/index.html  tela
public/app.js      envio do áudio, gravação, métricas e taxa de erro
public/styles.css  estilos
.env.example       modelo do .env (sem chaves)
```

## Licença

[MIT](LICENSE): pode clonar, usar e adaptar à vontade.
