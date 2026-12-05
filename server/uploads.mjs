export function fileMime(data, type) {
    const ascii = (start, end) => data.toString('ascii', start, end);
    if (type === 'pdf' && ascii(0, 5) === '%PDF-') return 'application/pdf';
    if (type !== 'pdf') {
        if (data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
        if (data.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
        if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
    }
    throw Object.assign(new Error(type === 'pdf' ? 'La ficha debe ser un PDF.' : 'Selecciona una imagen JPG, PNG o WebP.'), { status: 400 });
}
