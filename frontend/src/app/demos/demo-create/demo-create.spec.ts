import { provideRouter } from '@angular/router';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DemoCreate } from './demo-create';

describe('DemoCreate', () => {
  let component: DemoCreate;
  let fixture: ComponentFixture<DemoCreate>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DemoCreate],
      providers: [
        provideRouter([]),
        provideHttpClientTesting(),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(DemoCreate);
    component = fixture.componentInstance;
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('http://localhost:3000/api/bands').flush([]);
    http.expectOne('http://localhost:3000/api/bands/personal').flush({_id:'p', name:'My demos', personal:true});
    await fixture.whenStable();
    http.verify();
  });

  it('uploads without band setup', () => {
    component.createForm.patchValue({title:'Solo', description:'Take'});
    component.selectedFile = new File([], 'solo.mp3', {type:'audio/mpeg'});
    component.onSubmit();
    const req = TestBed.inject(HttpTestingController).expectOne('http://localhost:3000/api/demos');
    expect(req.request.body.get('bandId')).toBe('p');
    req.flush(null, {status:400, statusText:'Bad request'});
  });
});

