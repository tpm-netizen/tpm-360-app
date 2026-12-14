import Dexie from 'dexie'
import { supabase, configValida } from './supabase'

export const dbLocal = new Dexie('TPM360_MRM_OfflineDB')

dbLocal.version(2).stores({
  usuarios: 'codigo_interno, rol, activo',
  equipos: 'codigo_equipo, familia, estado_actual',
  plantillas_checklist: '++id, familia, orden',
  cola_reportes: '++local_id, codigo_equipo, sincronizado',
  cola_ordenes: '++local_id, codigo_equipo, sincronizado',
  cola_cierres: '++local_id, orden_id, sincronizado',
  ordenes_recibidas: 'id, codigo_equipo, estado_orden'
})

function registrarError(mensaje, error, mostrarAlertaError) {
  const detalle = error?.message || String(error)
  console.error(mensaje, detalle)
  if (mostrarAlertaError) alert(`${mensaje}: ${detalle}`)
}

// Sube una imagen Base64 al bucket evidencias-tpm y devuelve su URL pública
export async function subirFotoBase64(base64Data, prefijo) {
  if (!base64Data) return null
  const resBlob = await fetch(base64Data)
  const blob = await resBlob.blob()
  const nombreArchivo = `${prefijo}_${Date.now()}.jpg`

  const { error } = await supabase.storage
    .from('evidencias-tpm')
    .upload(nombreArchivo, blob, { contentType: 'image/jpeg' })

  if (error) throw error

  const { data } = supabase.storage.from('evidencias-tpm').getPublicUrl(nombreArchivo)
  return data.publicUrl
}

export async function sincronizarCatalogosLocales() {
  if (!navigator.onLine || !configValida || !supabase) {
    return { ok: false, motivo: 'Modo offline activo' }
  }

  try {
    const [resUsuarios, resEquipos, resPlantillas, resOrdenes] = await Promise.all([
      supabase.from('usuarios').select('*'),
      supabase.from('equipos').select('*').order('codigo_equipo'),
      supabase.from('plantillas_checklist').select('*').order('orden'),
      supabase.from('ordenes_mantenimiento').select('*').neq('estado_orden', 'COMPLETADA')
    ])

    if (resUsuarios.data?.length) {
      await dbLocal.usuarios.clear()
      await dbLocal.usuarios.bulkPut(resUsuarios.data)
    }
    if (resEquipos.data?.length) {
      await dbLocal.equipos.clear()
      await dbLocal.equipos.bulkPut(resEquipos.data)
    }
    if (resPlantillas.data?.length) {
      await dbLocal.plantillas_checklist.clear()
      await dbLocal.plantillas_checklist.bulkPut(resPlantillas.data)
    }
    if (resOrdenes.data) {
      await dbLocal.ordenes_recibidas.clear()
      await dbLocal.ordenes_recibidas.bulkPut(
        resOrdenes.data.map((orden) => ({
          ...orden,
          fecha_programada: orden.fecha_programada ?? orden.fecha_sugerida,
          subsistema_objetivo: orden.subsistema_objetivo ?? orden.subsistema,
          razones_tecnicas: orden.razones_tecnicas ?? orden.descripcion,
          creada_por: orden.creada_por ?? orden.supervisor
        }))
      )
    }

    return { ok: true }
  } catch (error) {
    console.error('Error sincronizando catálogos:', error)
    return { ok: false, motivo: error.message }
  }
}

export async function procesarColasPendientes(mostrarAlertaError = false) {
  if (!navigator.onLine) {
    const error = 'Sin conexión'
    if (mostrarAlertaError) alert(error)
    return { subidos: 0, error }
  }
  if (!configValida || !supabase) {
    const error = 'Configuración de Supabase no válida'
    if (mostrarAlertaError) alert(error)
    return { subidos: 0, error }
  }

  let totalSubidos = 0
  let ultimoError = null

  // Subir reportes pendientes del mecánico
  const todosReportes = await dbLocal.cola_reportes.toArray()
  const reportesPendientes = todosReportes.filter((rep) => !rep.sincronizado)
  for (const rep of reportesPendientes) {
    try {
      let fotoUrlFinal = rep.foto_url || null

      if (rep.foto_base64) {
        const resBlob = await fetch(rep.foto_base64)
        const blob = await resBlob.blob()
        const nombreArchivo = `${rep.codigo_equipo}_${Date.now()}.jpg`

        const { error: errUpload } = await supabase.storage
          .from('evidencias-tpm')
          .upload(nombreArchivo, blob, { contentType: 'image/jpeg' })

        if (!errUpload) {
          const { data: urlData } = supabase.storage
            .from('evidencias-tpm')
            .getPublicUrl(nombreArchivo)
          fotoUrlFinal = urlData.publicUrl
        } else {
          registrarError('Supabase rechazó la foto del reporte', errUpload, mostrarAlertaError)
          ultimoError = errUpload.message
        }
      }

      const {
        local_id,
        sincronizado: _sincronizado,
        foto_base64: _fotoBase64,
        nuevo_estado_equipo,
        nuevas_horas_equipo,
        ...datosInsertar
      } = rep
      datosInsertar.foto_url = fotoUrlFinal

      let { error: errInsert } = await supabase
        .from('reportes_intervenciones')
        .insert([datosInsertar])

      while (errInsert && errInsert.message.includes('Could not find the')) {
        const match = errInsert.message.match(/Could not find the '([^']+)' column/)
        if (!match) break
        delete datosInsertar[match[1]]
        const reintento = await supabase
          .from('reportes_intervenciones')
          .insert([datosInsertar])
        errInsert = reintento.error
      }

      if (errInsert) {
        registrarError('Supabase rechazó el reporte en cola', errInsert, mostrarAlertaError)
        ultimoError = errInsert.message
        continue
      }

      if (nuevo_estado_equipo) {
        const { error: errEquipo } = await supabase
          .from('equipos')
          .update({
            estado_actual: nuevo_estado_equipo,
            horometro_virtual: nuevas_horas_equipo
          })
          .eq('codigo_equipo', rep.codigo_equipo)

        if (errEquipo) {
          registrarError('Supabase rechazó la actualización del equipo', errEquipo, mostrarAlertaError)
          ultimoError = errEquipo.message
        }
      }

      await dbLocal.cola_reportes.delete(local_id)
      totalSubidos++
    } catch (e) {
      registrarError('Error de red al sincronizar reporte', e, mostrarAlertaError)
      ultimoError = e.message
    }
  }

  // Subir cierres de órdenes guardados offline por el mecánico
  const todosCierres = await dbLocal.cola_cierres.toArray()
  const cierresPendientes = todosCierres.filter((cierre) => !cierre.sincronizado)
  for (const cierre of cierresPendientes) {
    try {
      const fotoCierreUrl = await subirFotoBase64(
        cierre.foto_base64,
        `CIERRE_${cierre.codigo_equipo}`
      )
      const { error } = await supabase
        .from('ordenes_mantenimiento')
        .update({
          estado_orden: 'COMPLETADA',
          notas_cierre: cierre.notas_cierre,
          foto_cierre_url: fotoCierreUrl,
          fecha_cierre: cierre.fecha_cierre
        })
        .eq('id', cierre.orden_id)

      if (error) {
        registrarError('Supabase rechazó el cierre de orden', error, mostrarAlertaError)
        ultimoError = error.message
      } else {
        await dbLocal.cola_cierres.delete(cierre.local_id)
        totalSubidos++
      }
    } catch (e) {
      registrarError('Error de red al sincronizar cierre de orden', e, mostrarAlertaError)
      ultimoError = e.message
    }
  }

  // Subir órdenes creadas offline por el supervisor
  const todasOrdenes = await dbLocal.cola_ordenes.toArray()
  const ordenesPendientes = todasOrdenes.filter((ord) => !ord.sincronizado)
  for (const ord of ordenesPendientes) {
    try {
      const { local_id } = ord
      const payloadOrden = {
        codigo_equipo: ord.codigo_equipo,
        tipo_mantenimiento: ord.tipo_mantenimiento,
        fecha_sugerida: ord.fecha_sugerida ?? ord.fecha_programada,
        subsistema: ord.subsistema ?? ord.subsistema_objetivo,
        descripcion: ord.descripcion ?? ord.razones_tecnicas,
        supervisor: ord.supervisor ?? ord.creada_por,
        estado_orden: ord.estado_orden
      }
      const { error } = await supabase
        .from('ordenes_mantenimiento')
        .insert([payloadOrden])

      if (error) {
        registrarError('Supabase rechazó la orden en cola', error, mostrarAlertaError)
        ultimoError = error.message
      } else {
        await dbLocal.cola_ordenes.delete(local_id)
        totalSubidos++
      }
    } catch (e) {
      registrarError('Error de red al sincronizar orden', e, mostrarAlertaError)
      ultimoError = e.message
    }
  }

  if (totalSubidos > 0) {
    await sincronizarCatalogosLocales()
  }

  return { subidos: totalSubidos, error: ultimoError }
}
