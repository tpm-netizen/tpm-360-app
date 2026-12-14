// Reduce cualquier fotografía del celular a máx. 800px de ancho y ~150 KB (JPEG)
export function comprimirImagen(archivo) {
  return new Promise((resolve, reject) => {
    const lector = new FileReader()
    lector.readAsDataURL(archivo)
    lector.onload = (evento) => {
      const img = new Image()
      img.src = evento.target.result
      img.onload = () => {
        const canvas = document.createElement('canvas')
        const MAX_ANCHO = 800
        let ancho = img.width
        let alto = img.height

        if (ancho > MAX_ANCHO) {
          alto = Math.round((alto * MAX_ANCHO) / ancho)
          ancho = MAX_ANCHO
        }

        canvas.width = ancho
        canvas.height = alto
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0, ancho, alto)

        // Devuelve la imagen comprimida en formato Base64 ligero
        const dataUrl = canvas.toDataURL('image/jpeg', 0.72)
        resolve(dataUrl)
      }
      img.onerror = (err) => reject(err)
    }
    lector.onerror = (err) => reject(err)
  })
}
